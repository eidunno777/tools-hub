/**
 * host-research.ts — runs the user's own coding agent (Claude Code or Codex) in the background to
 * work out a new host app: where it is installed, what can be installed into it and where. The agent
 * uses the Tools Hub MCP tools (find_app, check_paths, create_host); success is the host file appearing.
 */
import { spawn, spawnSync, type ChildProcess } from 'child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { HostResearchEvent, ResearchAgentInfo } from '../../shared/host-defs'
import { buildHostPrompt } from '../../shared/ai-spec'
import { MCP_SERVER_NAME } from './mcp-core'

const TIMEOUT_MS = 8 * 60 * 1000

interface AgentSpec {
  info: ResearchAgentInfo
  command: string
  /** Codex can't be handed an MCP config on the command line, so it must already be connected. */
  needsConnection: boolean
  args(mcpConfigFile: string): string[]
}

const AGENTS: AgentSpec[] = [
  {
    info: { id: 'claude-code', label: 'Claude Code' },
    command: 'claude',
    needsConnection: false,
    args: (cfg) => [
      '-p',
      '--output-format', 'stream-json',
      '--verbose',
      '--mcp-config', cfg,
      '--strict-mcp-config',
      '--allowedTools', `mcp__${MCP_SERVER_NAME},WebSearch,WebFetch`,
    ],
  },
  {
    info: { id: 'codex', label: 'Codex' },
    command: 'codex',
    needsConnection: true,
    args: () => ['exec', '--json', '--skip-git-repo-check', '-s', 'read-only', '-'],
  },
]

const quoteWin = (a: string): string => (/[\s"&|<>^]/.test(a) ? `"${a.replace(/"/g, '')}"` : a)
const quotePosix = (a: string): string => `'${a.replace(/'/g, `'\\''`)}'`

/** npm installs these as .cmd/.ps1 shims on Windows, and GUI apps on macOS lack the login PATH, so go through a shell. */
function spawnCli(command: string, args: string[], cwd: string): ChildProcess {
  if (process.platform === 'win32') {
    return spawn(command, args.map(quoteWin), { cwd, shell: true, windowsHide: true })
  }
  return spawn(process.env.SHELL || '/bin/zsh', ['-lc', [command, ...args].map(quotePosix).join(' ')], { cwd })
}

let available: Promise<ResearchAgentInfo[]> | null = null

function hasCommand(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawnCli(command, ['--version'], tmpdir())
    const timer = setTimeout(() => {
      child.kill()
      resolve(false)
    }, 10000)
    child.on('error', () => resolve(false))
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code === 0)
    })
  })
}

export async function listResearchAgents(connected: ReadonlySet<string>): Promise<ResearchAgentInfo[]> {
  available ??= Promise.all(AGENTS.map(async (a) => ((await hasCommand(a.command)) ? a.info : null))).then(
    (list) => list.filter((x): x is ResearchAgentInfo => !!x)
  )
  return (await available).filter((info) => {
    const spec = AGENTS.find((a) => a.info.id === info.id)!
    return !spec.needsConnection || connected.has(info.id)
  })
}

const STEP_LABELS: Record<string, string> = {
  find_app: 'Looking for the app on this computer',
  check_paths: 'Checking folders on this computer',
  create_host: 'Saving the app to Tools Hub',
  validate_host: 'Checking where tools will be installed',
  list_hosts: 'Reading the apps Tools Hub already has',
  get_spec: 'Reading the Tools Hub format',
  websearch: 'Searching the documentation',
  web_search: 'Searching the documentation',
  webfetch: 'Reading the documentation',
}

/** Pulls tool calls and messages out of Claude Code stream-json and Codex --json lines. */
export function parseAgentLine(line: string): { tools: string[]; message?: string; final?: string; failed?: boolean } {
  let o: Record<string, unknown>
  try {
    o = JSON.parse(line) as Record<string, unknown>
  } catch {
    return { tools: [] }
  }
  const tools: string[] = []
  let message: string | undefined
  const content = (o.message as { content?: unknown } | undefined)?.content
  if (o.type === 'assistant' && Array.isArray(content)) {
    for (const c of content as Array<Record<string, unknown>>) {
      if (c.type === 'tool_use' && typeof c.name === 'string') tools.push(c.name)
      if (c.type === 'text' && typeof c.text === 'string') message = c.text
    }
  }
  if (o.type === 'result') {
    return { tools, final: typeof o.result === 'string' ? o.result : undefined, failed: o.is_error === true }
  }
  const item = o.item as Record<string, unknown> | undefined
  if (item && o.type === 'item.started') {
    if (typeof item.tool === 'string') tools.push(item.tool)
    else if (item.type === 'web_search') tools.push('web_search')
  }
  if (item && o.type === 'item.completed' && item.type === 'agent_message' && typeof item.text === 'string') message = item.text
  return { tools, message }
}

function stepLabel(tool: string): string | undefined {
  const name = tool.replace(new RegExp(`^mcp__${MCP_SERVER_NAME}__`), '').toLowerCase()
  return STEP_LABELS[name]
}

/** Agent replies are markdown; the UI shows plain text. */
export function plain(s: string): string {
  return s.replace(/\*\*|`/g, '').replace(/^#+\s*/gm, '').trim()
}

let current: { child: ChildProcess; cleanup: () => void } | null = null

export function cancelHostResearch(): void {
  if (!current) return
  const pid = current.child.pid
  if (process.platform === 'win32' && pid) spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true })
  else current.child.kill()
}

export interface ResearchRun {
  agentId: ResearchAgentInfo['id']
  appName: string
  cwd: string
  workspacePath?: string
  /** Contents of an MCP config file that starts the Tools Hub server. */
  mcpConfig: string
  /** Custom host id -> its definition as JSON, right now. A new or changed entry after the run means it worked. */
  hostSnapshot: () => Map<string, string>
  emit: (e: HostResearchEvent) => void
}

export function startHostResearch(run: ResearchRun): { ok: boolean; error?: string } {
  if (current) return { ok: false, error: 'Tools Hub is already setting up an app.' }
  const spec = AGENTS.find((a) => a.info.id === run.agentId)
  if (!spec) return { ok: false, error: 'Unknown agent.' }

  const dir = mkdtempSync(join(tmpdir(), 'tools-hub-research-'))
  const cfg = join(dir, 'mcp.json')
  writeFileSync(cfg, run.mcpConfig)

  const before = run.hostSnapshot()
  let child: ChildProcess
  try {
    child = spawnCli(spec.command, spec.args(cfg), run.cwd)
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  const timer = setTimeout(cancelHostResearch, TIMEOUT_MS)
  const cleanup = (): void => {
    clearTimeout(timer)
    rmSync(dir, { recursive: true, force: true })
    current = null
  }
  current = { child, cleanup }

  child.stdin?.end(buildHostPrompt({ appName: run.appName, workspacePath: run.workspacePath, unattended: true }))
  run.emit({ kind: 'step', text: `${spec.info.label} is researching ${run.appName}` })

  let lastMessage = ''
  let failed = false
  let stderr = ''
  let buf = ''
  const seen = new Set<string>()
  child.stdout?.on('data', (d: Buffer) => {
    buf += d.toString()
    const lines = buf.split(/\r?\n/)
    buf = lines.pop() ?? ''
    for (const line of lines) {
      const p = parseAgentLine(line)
      for (const t of p.tools) {
        const label = stepLabel(t)
        if (label && !seen.has(label)) {
          seen.add(label)
          run.emit({ kind: 'step', text: label })
        }
      }
      if (p.message) lastMessage = p.message
      if (p.final) lastMessage = p.final
      if (p.failed) failed = true
    }
  })
  child.stderr?.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-2000)
  })

  const finish = (code: number | null): void => {
    if (!current) return
    cleanup()
    const after = run.hostSnapshot()
    const ids = [...after.keys()]
    // The agent may redo an app that was already added, which replaces its file under the same id.
    const added = ids.find((id) => !before.has(id)) ?? ids.find((id) => before.get(id) !== after.get(id))
    if (added) {
      run.emit({ kind: 'done', text: plain(lastMessage).slice(0, 1200), hostId: added })
      return
    }
    const why = (failed || code !== 0 ? stderr.trim() || lastMessage : lastMessage).trim()
    run.emit({ kind: 'error', text: plain(why).slice(-600) || `${spec.info.label} stopped without adding the app.` })
  }
  child.on('error', (e) => {
    stderr += e.message
    finish(1)
  })
  child.on('close', finish)
  return { ok: true }
}

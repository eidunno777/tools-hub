import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, isAbsolute, join, relative } from 'path'
import { homedir } from 'os'
import type { AppVersion, ToolManifest } from '../../shared/types'
import type { HubSettings } from '../../shared/settings-types'
import { TOOL_KINDS, getKind, listKindHosts, kindsForHost } from '../../shared/tool-kinds'
import { buildSpecMarkdown } from '../../shared/ai-spec'
import { scanForManifests, validateManifest } from './catalog-scanner'
import { MANIFEST_FILE, createTool, readRawManifest, validateToolDir, writeRawManifest } from './tool-publisher'
import { listToolFiles } from './tool-files'
import { inferTool, invalidKeysFromErrors, repairManifest } from './tool-inferrer'
import { detectApps } from './app-detector'
import { detectGenericHosts } from '../hosts/registry'
import { RESCAN_SIGNAL_FILE } from './mcp-bridge'

/**
 * Transport-free core of the Tools Hub MCP server: tool definitions and a
 * JSON-RPC dispatcher. Pure Node (no electron) so it runs under
 * ELECTRON_RUN_AS_NODE=1 and is unit-testable. Actions that need the running
 * app (dev install, publish with confirmation) go through the `bridge`.
 */

export const MCP_SERVER_NAME = 'tools-hub'
export const MCP_SERVER_VERSION = '1.0.0'

export interface BridgeClient {
  call(method: string, params: unknown, timeoutMs?: number): Promise<unknown>
}

export interface McpDeps {
  /** Electron userData folder holding settings.json. */
  userDataDir: string
  bridge: BridgeClient
}

interface JsonRpcRequest {
  jsonrpc?: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string }
}

// ─── Settings + lookup ───────────────────────────────────────────────────────

export function readSettingsFile(userDataDir: string): Partial<HubSettings> {
  try {
    return JSON.parse(readFileSync(join(userDataDir, 'settings.json'), 'utf-8')) as Partial<HubSettings>
  } catch {
    return {}
  }
}

function authorOf(s: Partial<HubSettings>): string {
  return s.authorName?.trim() || process.env.USERNAME || process.env.USER || 'Unknown'
}

function signalRescan(userDataDir: string): void {
  try {
    mkdirSync(userDataDir, { recursive: true })
    writeFileSync(join(userDataDir, RESCAN_SIGNAL_FILE), String(Date.now()))
  } catch {
    /* the hub also rescans on focus, so a missing signal is harmless */
  }
}

interface LocalTool {
  manifest: ToolManifest
  dir: string
  source: 'workspace' | 'folder'
}

async function listLocalTools(s: Partial<HubSettings>): Promise<LocalTool[]> {
  const out: LocalTool[] = []
  const seen = new Set<string>()
  const roots: Array<{ dir: string; source: LocalTool['source'] }> = []
  if (s.workspacePath) roots.push({ dir: s.workspacePath, source: 'workspace' })
  for (const src of s.sources ?? []) {
    if (src.type === 'folder' && src.enabled && src.path) roots.push({ dir: src.path, source: 'folder' })
  }
  for (const r of roots) {
    for (const m of await scanForManifests(r.dir)) {
      if (!m._toolDir || seen.has(`${r.source}:${m.id}`)) continue
      seen.add(`${r.source}:${m.id}`)
      out.push({ manifest: m, dir: m._toolDir, source: r.source })
    }
  }
  return out
}

// ─── Tool results ────────────────────────────────────────────────────────────

class ToolError extends Error {}

function textResult(value: unknown): { content: Array<{ type: 'text'; text: string }>; isError?: boolean } {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }
}

function errorResult(message: string): ReturnType<typeof textResult> {
  return { ...textResult(message), isError: true }
}

function str(args: Record<string, unknown>, key: string, required = true): string {
  const v = args[key]
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (required) throw new ToolError(`Missing required argument "${key}".`)
  return ''
}

// ─── Tool definitions ────────────────────────────────────────────────────────

const KIND_KEYS = TOOL_KINDS.map((k) => k.key)

export const MCP_TOOLS = [
  {
    name: 'get_spec',
    description:
      'Returns the Tools Hub tool format: manifest rules and the table of tool kinds. Read this before writing a tool by hand.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_hosts',
    description:
      'Lists supported host apps (After Effects, Cinema 4D, Blender, ...), the tool kinds each supports, and which are installed on this machine.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_tools',
    description: 'Lists tools in the user workspace and shared folders with id, name, version and location.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_tool',
    description:
      'Creates a tool in the user workspace from a kind template, optionally replacing starter files with your own. The tool appears in Tools Hub as a draft. Call validate_tool afterwards.',
    inputSchema: {
      type: 'object',
      properties: {
        kindKey: { type: 'string', enum: KIND_KEYS, description: 'Tool kind, e.g. ae-script, blender-addon.' },
        name: { type: 'string', description: 'Display name; also becomes the folder name.' },
        description: { type: 'string' },
        id: { type: 'string', description: 'Optional kebab-case id. Defaults to the name.' },
        files: {
          type: 'array',
          description: 'Payload files to write into the tool folder (replace the starter files). Paths are relative to the tool folder.',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, content: { type: 'string' } },
            required: ['path', 'content'],
          },
        },
        manifest: { type: 'object', description: 'Manifest fields to merge over the template (e.g. icon, description).' },
      },
      required: ['kindKey', 'name'],
      additionalProperties: false,
    },
  },
  {
    name: 'validate_tool',
    description:
      'Checks a tool against the manifest schema and re-detects its type from the files. Returns errors, warnings and suggested fixes. Pass fix=true to apply safe fixes (fills missing or invalid manifest fields only).',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        fix: { type: 'boolean', description: 'Apply the suggested manifest fixes.' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'dev_install',
    description:
      'Installs a workspace tool into its host app for testing (live link when possible). Requires the Tools Hub app to be running.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        appPath: { type: 'string', description: 'Host app install path when several versions are installed.' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'publish_tool',
    description:
      'Publishes a workspace tool to the shared folder. The user must approve a confirmation dialog in Tools Hub. Requires the app to be running.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        bump: { type: 'string', enum: ['patch', 'minor', 'major', 'none'], description: 'Defaults to patch.' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
] as const

// ─── Tool handlers ───────────────────────────────────────────────────────────

function hostInstalls(host: string, apps: ReturnType<typeof detectApps>, generic: Record<string, AppVersion[]>): AppVersion[] {
  if (host === 'aftereffects') return apps.afterEffects
  if (host === 'cinema4d') return apps.cinema4d
  if (host === 'houdini') return apps.houdini
  return generic[host] ?? []
}

async function listHosts(deps: McpDeps): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  const overrides = s.hostOverrides ?? {}
  const apps = detectApps(overrides)
  const generic = await detectGenericHosts(overrides)
  return listKindHosts().map((h) => ({
    id: h.id,
    label: h.label,
    installed: hostInstalls(h.id, apps, generic).map((a) => ({ name: a.name, path: a.path })),
    kinds: kindsForHost(h.id).map((k) => ({ key: k.key, label: k.label, toolType: k.toolType, summary: k.summary })),
  }))
}

function safeJoin(base: string, rel: string): string {
  const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '')
  const target = join(base, ...norm.split('/'))
  const back = relative(base, target)
  if (!norm || back.startsWith('..') || isAbsolute(back)) throw new ToolError(`Path "${rel}" is outside the tool folder.`)
  return target
}

async function createToolHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  if (!s.workspacePath) throw new ToolError('No workspace folder is set. Ask the user to choose one in Tools Hub (Settings).')
  const kindKey = str(args, 'kindKey')
  if (!getKind(kindKey)) throw new ToolError(`Unknown kindKey "${kindKey}". Call list_hosts for valid keys.`)

  const res = createTool(
    { stateDir: deps.userDataDir, authorName: authorOf(s) },
    s.workspacePath,
    { kindKey, name: str(args, 'name'), description: str(args, 'description', false), id: str(args, 'id', false) || undefined }
  )
  if (!res.ok) throw new ToolError(res.error)

  const written: string[] = []
  const files = Array.isArray(args.files) ? (args.files as Array<{ path?: unknown; content?: unknown }>) : []
  for (const f of files) {
    if (typeof f.path !== 'string' || typeof f.content !== 'string') throw new ToolError('Each file needs string "path" and "content".')
    if (f.path.replace(/\\/g, '/') === MANIFEST_FILE) throw new ToolError('Use the "manifest" argument to change manifest fields.')
    const to = safeJoin(res.toolDir, f.path)
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, f.content)
    written.push(f.path)
  }

  let manifestErrors: string[] = []
  if (args.manifest && typeof args.manifest === 'object') {
    const merged = { ...(res.manifest as unknown as Record<string, unknown>), ...(args.manifest as Record<string, unknown>) }
    writeRawManifest(res.toolDir, merged)
    manifestErrors = validateManifest(merged)
  }

  signalRescan(deps.userDataDir)
  return {
    toolId: (readRawManifest(res.toolDir)?.id as string) ?? res.manifest.id,
    toolDir: res.toolDir,
    files: [...new Set([...res.files, ...written])],
    howToTest: res.howToTest,
    binary: res.binary,
    manifestErrors,
    next: 'Call validate_tool, then dev_install so the tool is ready to test in the host app (workspace tools are live-linked). Publishing is the user\'s decision.',
  }
}

async function validateToolHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  const id = str(args, 'toolId')
  const tool = (await listLocalTools(s)).find((t) => t.manifest.id === id)
  if (!tool) throw new ToolError(`No tool with id "${id}" found in the workspace or folder sources.`)

  const report = validateToolDir(tool.dir)
  const raw = readRawManifest(tool.dir)
  const files = listToolFiles(tool.dir).filter((f) => f !== MANIFEST_FILE)
  const inferred = inferTool({
    name: tool.manifest.name,
    files,
    read: (rel) => {
      try {
        return readFileSync(join(tool.dir, ...rel.split('/')), 'utf-8').slice(0, 64 * 1024)
      } catch {
        return null
      }
    },
    author: authorOf(s),
  })

  const warnings = [...report.warnings]
  const declared = raw?.toolType
  const inferredType = inferred.kindKey ? getKind(inferred.kindKey)?.toolType : undefined
  if (inferred.kindKey && inferred.confidence !== 'low' && inferredType && declared && inferredType !== declared) {
    warnings.push(`Files look like "${inferred.kindKey}" (${inferredType}) but the manifest says toolType "${String(declared)}".`)
  }

  let suggestedFixes: string[] = []
  let applied: string[] = []
  if (raw && report.errors.length) {
    const fix = repairManifest(raw, inferred, invalidKeysFromErrors(report.errors))
    suggestedFixes = fix.changed
    if (args.fix === true && fix.changed.length) {
      writeRawManifest(tool.dir, fix.manifest)
      applied = fix.changed
      signalRescan(deps.userDataDir)
    }
  }

  const after = applied.length ? validateToolDir(tool.dir) : report
  return {
    toolId: id,
    valid: after.errors.length === 0,
    errors: after.errors,
    warnings,
    detected: { kindKey: inferred.kindKey ?? null, confidence: inferred.confidence, reasons: inferred.reasons },
    suggestedFixes,
    applied,
  }
}

async function bridgeCall(deps: McpDeps, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
  try {
    return await deps.bridge.call(method, params, timeoutMs)
  } catch (err) {
    throw new ToolError((err as Error).message)
  }
}

export async function callTool(deps: McpDeps, name: string, args: Record<string, unknown>): Promise<ReturnType<typeof textResult>> {
  try {
    switch (name) {
      case 'get_spec':
        return textResult(buildSpecMarkdown())
      case 'list_hosts':
        return textResult(await listHosts(deps))
      case 'list_tools': {
        const tools = await listLocalTools(readSettingsFile(deps.userDataDir))
        return textResult(
          tools.map((t) => ({
            id: t.manifest.id,
            name: t.manifest.name,
            version: t.manifest.version,
            toolType: t.manifest.toolType,
            location: t.source,
            dir: t.dir,
          }))
        )
      }
      case 'create_tool':
        return textResult(await createToolHandler(deps, args))
      case 'validate_tool':
        return textResult(await validateToolHandler(deps, args))
      case 'dev_install':
        return textResult(await bridgeCall(deps, 'dev_install', { toolId: str(args, 'toolId'), appPath: str(args, 'appPath', false) || undefined }, 5 * 60_000))
      case 'publish_tool':
        return textResult(await bridgeCall(deps, 'publish_tool', { toolId: str(args, 'toolId'), bump: str(args, 'bump', false) || 'patch' }, 5 * 60_000))
      default:
        return errorResult(`Unknown tool "${name}".`)
    }
  } catch (err) {
    return errorResult(err instanceof ToolError ? err.message : `Unexpected error: ${(err as Error).message}`)
  }
}

// ─── JSON-RPC dispatch ───────────────────────────────────────────────────────

const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

/** Handle one JSON-RPC message. Returns null for notifications. */
export async function handleRpc(deps: McpDeps, msg: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  const id = msg.id ?? null
  const isNotification = msg.id === undefined
  const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result })
  const err = (code: number, message: string): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } })

  switch (msg.method) {
    case 'initialize': {
      const wanted = typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : ''
      return ok({
        protocolVersion: SUPPORTED_PROTOCOLS.includes(wanted) ? wanted : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
        instructions:
          'Create tools for creative apps in the Tools Hub workspace. Call list_hosts, then create_tool, then validate_tool. Use publish_tool only when the user asks to share.',
      })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: MCP_TOOLS })
    case 'tools/call': {
      const name = typeof msg.params?.name === 'string' ? msg.params.name : ''
      const args = (msg.params?.arguments as Record<string, unknown> | undefined) ?? {}
      return ok(await callTool(deps, name, args))
    }
    default:
      if (isNotification || msg.method.startsWith('notifications/')) return null
      return err(-32601, `Method not found: ${msg.method}`)
  }
}

/** Default userData folder when the hub did not pass TOOLS_HUB_USER_DATA. */
export function defaultUserDataDir(): string {
  const name = 'tools-hub'
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), name)
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', name)
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), name)
}
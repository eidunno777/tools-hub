import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { MCP_SERVER_NAME } from './mcp-core'
import { installSkill, removeSkill, skillState } from './mcp-skills'
import type { McpClientId, McpClientStatus, McpConnectResult } from '../../shared/authoring-types'

export interface McpServerEntry {
  command: string
  args: string[]
  env: Record<string, string>
}

export interface McpPaths {
  home: string
  platform: NodeJS.Platform
  /** %APPDATA% on Windows. */
  appData?: string
  /** %LOCALAPPDATA% on Windows (used to find the Microsoft Store build of Claude Desktop). */
  localAppData?: string
}

export interface McpLaunch {
  /** Path to the Tools Hub binary (process.execPath). */
  execPath: string
  /** Path to the built mcp-server.js. */
  serverScript: string
  userDataDir: string
}

const LABELS: Record<McpClientId, string> = {
  cursor: 'Cursor',
  'claude-desktop': 'Claude Desktop',
  'claude-code': 'Claude Code',
  codex: 'Codex',
}

export function buildServerEntry(l: McpLaunch): McpServerEntry {
  return {
    command: l.execPath,
    args: [l.serverScript],
    env: { ELECTRON_RUN_AS_NODE: '1', TOOLS_HUB_USER_DATA: l.userDataDir },
  }
}

export function clientConfigPath(id: McpClientId, p: McpPaths): string {
  switch (id) {
    case 'cursor':
      return join(p.home, '.cursor', 'mcp.json')
    case 'claude-code':
      return join(p.home, '.claude.json')
    case 'codex':
      return join(p.home, '.codex', 'config.toml')
    case 'claude-desktop':
      if (p.platform === 'win32') return claudeDesktopWinConfig(p)
      if (p.platform === 'darwin') return join(p.home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      return join(p.home, '.config', 'Claude', 'claude_desktop_config.json')
  }
}

const CLAUDE_CONFIG_FILE = 'claude_desktop_config.json'

/**
 * Where Claude Desktop keeps claude_desktop_config.json on Windows depends on how and which version
 * is installed, and it has moved between versions:
 *   1. %LOCALAPPDATA%\Claude-Data\claude_*        (current Store/MSIX builds)
 *   2. %LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude   (older Store builds)
 *   3. %APPDATA%\Claude                           (direct installer)
 * Claude rewrites its config whenever it runs, so among files that exist the newest one is the live one.
 */
function claudeDesktopWinCandidates(p: McpPaths): string[] {
  const local = p.localAppData ?? join(p.home, 'AppData', 'Local')
  const dirs: string[] = []
  const addMatching = (parent: string, re: RegExp, tail: string[]): void => {
    try {
      for (const d of readdirSync(parent)) if (re.test(d)) dirs.push(join(parent, d, ...tail))
    } catch {
      /* folder doesn't exist */
    }
  }
  addMatching(join(local, 'Claude-Data'), /^claude_/i, [])
  addMatching(join(local, 'Packages'), /^Claude_/i, ['LocalCache', 'Roaming', 'Claude'])
  dirs.push(join(p.appData ?? join(p.home, 'AppData', 'Roaming'), 'Claude'))
  return dirs
}

function claudeDesktopWinConfig(p: McpPaths): string {
  const dirs = claudeDesktopWinCandidates(p)
  const files = dirs.map((d) => join(d, CLAUDE_CONFIG_FILE)).filter((f) => existsSync(f))
  if (files.length) {
    return files.map((f) => ({ f, t: statSync(f).mtimeMs })).sort((a, b) => b.t - a.t)[0].f
  }
  // No config yet: use the first install location that exists on disk, else the classic one.
  const dir = dirs.find((d) => existsSync(d) || existsSync(dirname(d))) ?? dirs[dirs.length - 1]
  return join(dir, CLAUDE_CONFIG_FILE)
}

const RESTART_HINTS: Record<McpClientId, string> = {
  cursor: 'Turn on "tools-hub" in Settings → MCP.',
  'claude-desktop': 'Quit Claude from the tray, reopen it, then start a new chat.',
  'claude-code': 'Start a new session.',
  codex: 'Quit Codex from the tray, reopen it, then start a new thread.',
}

const USAGE_NOTES: Partial<Record<McpClientId, string>> = {
  codex: 'Works in project threads, not ChatGPT chats.',
}

function isDetected(id: McpClientId, path: string, p: McpPaths): boolean {
  if (existsSync(path)) return true
  // Config may not exist yet even when the app is installed; check for its folder.
  if (id === 'claude-code') return existsSync(join(p.home, '.claude'))
  return existsSync(dirname(path))
}

// ─── Codex (TOML) ────────────────────────────────────────────────────────────
// Codex (CLI, IDE extension and the desktop app) shares ~/.codex/config.toml.
// We only touch our own [mcp_servers.<name>] tables and leave the rest verbatim.

const tomlStr = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

export function buildCodexBlock(entry: McpServerEntry): string {
  const name = MCP_SERVER_NAME
  const lines = [
    `[mcp_servers.${name}]`,
    `command = ${tomlStr(entry.command)}`,
    `args = [${entry.args.map(tomlStr).join(', ')}]`,
    '',
    `[mcp_servers.${name}.env]`,
    ...Object.entries(entry.env).map(([k, v]) => `${k} = ${tomlStr(v)}`),
  ]
  return lines.join('\n')
}

const HEADER_RE = /^\s*\[/
const OURS_RE = new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*("?)${MCP_SERVER_NAME}\\1\\s*(\\.[^\\]]*)?\\]`)

/** Remove our [mcp_servers.<name>] tables (and sub-tables) from a TOML document. */
export function stripCodexBlock(toml: string): string {
  const eol = toml.includes('\r\n') ? '\r\n' : '\n'
  const out: string[] = []
  let skipping = false
  let removed = false
  for (const line of toml.split(/\r?\n/)) {
    if (HEADER_RE.test(line)) skipping = OURS_RE.test(line)
    if (skipping) removed = true
    else out.push(line)
  }
  if (!removed) return toml // untouched: keep the user's file byte-for-byte
  // Drop the blank lines that separated our block from what came before it.
  while (out.length && out[out.length - 1].trim() === '') out.pop()
  return out.length ? out.join(eol) + eol : ''
}

export function upsertCodexBlock(toml: string, entry: McpServerEntry): string {
  const eol = toml.includes('\r\n') ? '\r\n' : '\n'
  const base = stripCodexBlock(toml).replace(/\s+$/, '')
  const block = buildCodexBlock(entry).replace(/\n/g, eol)
  return (base ? base + eol + eol : '') + block + eol
}

function codexConnected(toml: string, entry: McpServerEntry): boolean {
  const norm = (s: string): string => s.replace(/\r\n/g, '\n')
  return norm(toml).includes(buildCodexBlock(entry))
}

function writeTextAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, path)
}

function readJson(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {}
  const raw = readFileSync(path, 'utf-8').trim()
  if (!raw) return {}
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${path} is not a JSON object`)
  }
  return parsed as Record<string, unknown>
}

function writeJsonAtomic(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf-8')
  renameSync(tmp, path)
}

function sameEntry(a: unknown, b: McpServerEntry): boolean {
  if (!a || typeof a !== 'object') return false
  const e = a as Partial<McpServerEntry>
  return e.command === b.command && JSON.stringify(e.args) === JSON.stringify(b.args)
}

export type McpEntryState = 'absent' | 'current' | 'stale'

/** Whether a client's config has our entry, and if so whether it matches the current app binary. */
export function entryState(id: McpClientId, p: McpPaths, l: McpLaunch): McpEntryState {
  const entry = buildServerEntry(l)
  const configPath = clientConfigPath(id, p)
  try {
    if (!existsSync(configPath)) return 'absent'
    if (id === 'codex') {
      const toml = readFileSync(configPath, 'utf-8')
      if (codexConnected(toml, entry)) return 'current'
      return toml.split(/\r?\n/).some((line) => OURS_RE.test(line)) ? 'stale' : 'absent'
    }
    const ours = (readJson(configPath).mcpServers as Record<string, unknown> | undefined)?.[MCP_SERVER_NAME]
    if (ours === undefined) return 'absent'
    return sameEntry(ours, entry) ? 'current' : 'stale'
  } catch {
    return 'absent' // unreadable config counts as not connected
  }
}

export function getMcpStatus(p: McpPaths, l: McpLaunch, restartPending: ReadonlySet<McpClientId> = new Set()): McpClientStatus[] {
  return (['cursor', 'claude-desktop', 'claude-code', 'codex'] as McpClientId[]).map((id) => {
    const configPath = clientConfigPath(id, p)
    const state = entryState(id, p, l)
    return {
      id,
      label: LABELS[id],
      configPath,
      detected: isDetected(id, configPath, p),
      connected: state === 'current',
      stale: state === 'stale',
      restartNeeded: state !== 'absent' && restartPending.has(id),
      restartHint: RESTART_HINTS[id],
      usageNote: USAGE_NOTES[id],
      skill: skillState(id, p.home),
    }
  })
}

/**
 * Rewrite our entry in every client that already has one pointing somewhere else (app moved,
 * reinstalled or updated). Never adds the server to a client the user hasn't connected.
 */
export function healMcp(p: McpPaths, l: McpLaunch): McpClientId[] {
  const stale = (['cursor', 'claude-desktop', 'claude-code', 'codex'] as McpClientId[]).filter((id) => entryState(id, p, l) === 'stale')
  return connectMcp(stale, p, l)
    .filter((r) => r.ok)
    .map((r) => r.id)
}

/** Add or update our entry in each requested client's config, keeping everything else intact. */
/** Connect = write the MCP entry, plus install the matching user-level skill where the app supports one. */
export function connectMcp(ids: McpClientId[], p: McpPaths, l: McpLaunch): McpConnectResult[] {
  return connectEntries(ids, p, l).map((r) => {
    if (r.ok) {
      try {
        installSkill(r.id, p.home)
      } catch {
        /* the connection works without the skill */
      }
    }
    return r
  })
}

export function disconnectMcp(ids: McpClientId[], p: McpPaths): McpConnectResult[] {
  return disconnectEntries(ids, p).map((r) => {
    if (r.ok) {
      try {
        removeSkill(r.id, p.home)
      } catch {
        /* ignore */
      }
    }
    return r
  })
}

/** Keep the skill text current for clients that are already connected (runs at app start). */
export function refreshSkills(p: McpPaths, l: McpLaunch): void {
  for (const id of ['cursor', 'claude-code', 'codex'] as McpClientId[]) {
    try {
      if (entryState(id, p, l) !== 'absent') installSkill(id, p.home)
    } catch {
      /* best effort */
    }
  }
}

function connectEntries(ids: McpClientId[], p: McpPaths, l: McpLaunch): McpConnectResult[] {
  const entry = buildServerEntry(l)
  return ids.map((id) => {
    const configPath = clientConfigPath(id, p)
    try {
      if (id === 'codex') {
        const current = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : ''
        writeTextAtomic(configPath, upsertCodexBlock(current, entry))
        return { id, label: LABELS[id], ok: true }
      }
      const cfg = readJson(configPath)
      const servers = (cfg.mcpServers && typeof cfg.mcpServers === 'object' ? cfg.mcpServers : {}) as Record<string, unknown>
      servers[MCP_SERVER_NAME] = entry
      cfg.mcpServers = servers
      writeJsonAtomic(configPath, cfg)
      return { id, label: LABELS[id], ok: true }
    } catch (e) {
      return { id, label: LABELS[id], ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}

function disconnectEntries(ids: McpClientId[], p: McpPaths): McpConnectResult[] {
  return ids.map((id) => {
    const configPath = clientConfigPath(id, p)
    try {
      if (!existsSync(configPath)) return { id, label: LABELS[id], ok: true }
      if (id === 'codex') {
        const current = readFileSync(configPath, 'utf-8')
        const next = stripCodexBlock(current)
        if (next !== current) writeTextAtomic(configPath, next)
        return { id, label: LABELS[id], ok: true }
      }
      const cfg = readJson(configPath)
      const servers = cfg.mcpServers as Record<string, unknown> | undefined
      if (servers && MCP_SERVER_NAME in servers) {
        delete servers[MCP_SERVER_NAME]
        writeJsonAtomic(configPath, cfg)
      }
      return { id, label: LABELS[id], ok: true }
    } catch (e) {
      return { id, label: LABELS[id], ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}

/** Snippet users can paste into any other MCP-capable app. */
export function configSnippet(l: McpLaunch): string {
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: buildServerEntry(l) } }, null, 2)
}

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { MCP_SERVER_NAME } from './mcp-core'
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
      if (p.platform === 'win32') return join(p.appData ?? join(p.home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json')
      if (p.platform === 'darwin') return join(p.home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
      return join(p.home, '.config', 'Claude', 'claude_desktop_config.json')
  }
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

export function getMcpStatus(p: McpPaths, l: McpLaunch): McpClientStatus[] {
  const entry = buildServerEntry(l)
  return (['cursor', 'claude-desktop', 'claude-code', 'codex'] as McpClientId[]).map((id) => {
    const configPath = clientConfigPath(id, p)
    let connected = false
    try {
      if (id === 'codex') {
        connected = existsSync(configPath) && codexConnected(readFileSync(configPath, 'utf-8'), entry)
        return { id, label: LABELS[id], configPath, detected: isDetected(id, configPath, p), connected }
      }
      const servers = readJson(configPath).mcpServers as Record<string, unknown> | undefined
      connected = sameEntry(servers?.[MCP_SERVER_NAME], entry)
    } catch {
      /* unreadable config counts as not connected */
    }
    return { id, label: LABELS[id], configPath, detected: isDetected(id, configPath, p), connected }
  })
}

/** Add or update our entry in each requested client's config, keeping everything else intact. */
export function connectMcp(ids: McpClientId[], p: McpPaths, l: McpLaunch): McpConnectResult[] {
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

export function disconnectMcp(ids: McpClientId[], p: McpPaths): McpConnectResult[] {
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

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { callTool, handleRpc, MCP_TOOLS, type BridgeClient, type McpDeps } from '../main/services/mcp-core'
import { startBridge, createBridgeClient, BRIDGE_INFO_FILE, RESCAN_SIGNAL_FILE, type RunningBridge } from '../main/services/mcp-bridge'
import {
  buildServerEntry,
  clientConfigPath,
  configSnippet,
  connectMcp,
  disconnectMcp,
  getMcpStatus,
  type McpLaunch,
  type McpPaths,
} from '../main/services/mcp-config'

let root: string
let userData: string
let workspace: string
let calls: Array<{ method: string; params: unknown }>

const bridge: BridgeClient = {
  async call(method, params) {
    calls.push({ method, params })
    return { ok: true }
  },
}
const deps = (): McpDeps => ({ userDataDir: userData, bridge })

function parse(res: Awaited<ReturnType<typeof callTool>>): any {
  return JSON.parse(res.content[0].text)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-mcp-'))
  userData = join(root, 'userData')
  workspace = join(root, 'workspace')
  mkdirSync(userData, { recursive: true })
  mkdirSync(workspace, { recursive: true })
  writeFileSync(join(userData, 'settings.json'), JSON.stringify({ workspacePath: workspace, sources: [], authorName: 'Tester' }))
  calls = []
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('JSON-RPC', () => {
  it('initializes and echoes a supported protocol version', async () => {
    const res = await handleRpc(deps(), { id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } })
    expect((res?.result as any).protocolVersion).toBe('2024-11-05')
    expect((res?.result as any).serverInfo.name).toBe('tools-hub')
  })

  it('lists every defined tool', async () => {
    const res = await handleRpc(deps(), { id: 2, method: 'tools/list' })
    const names = ((res?.result as any).tools as Array<{ name: string }>).map((t) => t.name)
    expect(names).toEqual(MCP_TOOLS.map((t) => t.name))
    expect(names).toEqual(expect.arrayContaining(['get_spec', 'list_hosts', 'list_tools', 'create_tool', 'validate_tool', 'dev_install', 'publish_tool']))
  })

  it('returns null for notifications and an error for unknown methods', async () => {
    expect(await handleRpc(deps(), { method: 'notifications/initialized' })).toBeNull()
    const res = await handleRpc(deps(), { id: 3, method: 'nope' })
    expect(res?.error?.code).toBe(-32601)
  })
})

describe('tools', () => {
  it('get_spec returns the spec markdown', async () => {
    const res = await callTool(deps(), 'get_spec', {})
    expect(res.content[0].text).toContain('tool.manifest.json')
  })

  it('list_hosts includes kinds per host', async () => {
    const hosts = parse(await callTool(deps(), 'list_hosts', {}))
    expect(hosts.length).toBeGreaterThan(3)
    expect(hosts.every((h: any) => Array.isArray(h.kinds) && h.kinds.length > 0)).toBe(true)
  })

  it('create_tool writes a valid tool into the workspace and signals a rescan', async () => {
    const res = await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Wiggle Helper', description: 'Wiggles things' })
    expect(res.isError).toBeUndefined()
    const out = parse(res)
    expect(out.manifestErrors).toEqual([])
    expect(existsSync(join(out.toolDir, 'tool.manifest.json'))).toBe(true)
    expect(existsSync(join(userData, RESCAN_SIGNAL_FILE))).toBe(true)

    const list = parse(await callTool(deps(), 'list_tools', {}))
    expect(list.map((t: any) => t.id)).toContain(out.toolId)
  })

  it('create_tool replaces starter files and rejects paths outside the tool folder', async () => {
    const ok = await callTool(deps(), 'create_tool', {
      kindKey: 'ae-script',
      name: 'Custom',
      files: [{ path: 'extra/helper.jsx', content: '// hi' }],
    })
    expect(readFileSync(join(parse(ok).toolDir, 'extra', 'helper.jsx'), 'utf-8')).toBe('// hi')

    const bad = await callTool(deps(), 'create_tool', {
      kindKey: 'ae-script',
      name: 'Escape',
      files: [{ path: '../../evil.txt', content: 'x' }],
    })
    expect(bad.isError).toBe(true)
    expect(existsSync(join(root, 'evil.txt'))).toBe(false)
  })

  it('create_tool reports unknown kinds and missing workspace', async () => {
    expect((await callTool(deps(), 'create_tool', { kindKey: 'nope', name: 'X' })).isError).toBe(true)
    writeFileSync(join(userData, 'settings.json'), '{}')
    const res = await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'X' })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toContain('workspace')
  })

  it('validate_tool passes a fresh tool and repairs a broken manifest with fix=true', async () => {
    const created = parse(await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Fixable' }))
    expect(parse(await callTool(deps(), 'validate_tool', { toolId: created.toolId })).valid).toBe(true)

    const manifestPath = join(created.toolDir, 'tool.manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
    manifest.version = 'not-a-version'
    writeFileSync(manifestPath, JSON.stringify(manifest))

    const check = parse(await callTool(deps(), 'validate_tool', { toolId: created.toolId }))
    expect(check.valid).toBe(false)
    expect(check.suggestedFixes.length).toBeGreaterThan(0)
    expect(check.applied).toEqual([])

    const fixed = parse(await callTool(deps(), 'validate_tool', { toolId: created.toolId, fix: true }))
    expect(fixed.valid).toBe(true)
    expect(fixed.applied.length).toBeGreaterThan(0)
  })

  it('validate_tool errors for an unknown tool', async () => {
    expect((await callTool(deps(), 'validate_tool', { toolId: 'ghost' })).isError).toBe(true)
  })

  it('dev_install and publish_tool are relayed through the bridge', async () => {
    await callTool(deps(), 'dev_install', { toolId: 'a' })
    await callTool(deps(), 'publish_tool', { toolId: 'a', bump: 'minor' })
    await callTool(deps(), 'publish_tool', { toolId: 'a' })
    expect(calls.map((c) => c.method)).toEqual(['dev_install', 'publish_tool', 'publish_tool'])
    expect((calls[1].params as any).bump).toBe('minor')
    expect((calls[2].params as any).bump).toBe('patch')
  })

  it('bridge failures surface as tool errors, not crashes', async () => {
    const failing: McpDeps = { userDataDir: userData, bridge: { call: async () => { throw new Error('Tools Hub is not running.') } } }
    const res = await callTool(failing, 'publish_tool', { toolId: 'a' })
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toContain('not running')
  })

  it('requires required arguments', async () => {
    expect((await callTool(deps(), 'publish_tool', {})).isError).toBe(true)
    expect((await callTool(deps(), 'unknown_tool', {})).isError).toBe(true)
  })
})

describe('bridge', () => {
  let running: RunningBridge | null = null
  afterEach(() => {
    running?.close()
    running = null
  })

  async function waitForInfo(): Promise<void> {
    const info = join(userData, BRIDGE_INFO_FILE)
    for (let i = 0; i < 100 && !existsSync(info); i++) await new Promise((r) => setTimeout(r, 20))
  }

  it('relays authenticated calls and returns handler results and errors', async () => {
    running = startBridge(userData, {
      echo: async (p) => ({ got: p.value }),
      boom: async () => {
        throw new Error('declined')
      },
    })
    await waitForInfo()
    const client = createBridgeClient(userData)
    expect(await client.call('echo', { value: 7 })).toEqual({ got: 7 })
    await expect(client.call('boom', {})).rejects.toThrow('declined')
    await expect(client.call('missing', {})).rejects.toThrow('Unknown method')
  })

  it('rejects a wrong token', async () => {
    running = startBridge(userData, { echo: async () => ({}) })
    await waitForInfo()
    const infoPath = join(userData, BRIDGE_INFO_FILE)
    const info = JSON.parse(readFileSync(infoPath, 'utf-8'))
    writeFileSync(infoPath, JSON.stringify({ ...info, token: 'wrong' }))
    await expect(createBridgeClient(userData).call('echo', {})).rejects.toThrow('Unauthorized')
  })

  it('reports that the app is not running when there is no bridge', async () => {
    await expect(createBridgeClient(userData).call('echo', {})).rejects.toThrow(/not running/i)
  })

  it('removes bridge info on close', async () => {
    running = startBridge(userData, {})
    await waitForInfo()
    running.close()
    running = null
    expect(existsSync(join(userData, BRIDGE_INFO_FILE))).toBe(false)
  })
})

describe('client config writer', () => {
  let home: string
  let paths: McpPaths
  const launch = (): McpLaunch => ({ execPath: '/Apps/Tools Hub', serverScript: '/Apps/out/main/mcp-server.js', userDataDir: userData })

  beforeEach(() => {
    home = join(root, 'home')
    mkdirSync(home, { recursive: true })
    paths = { home, platform: 'darwin' }
  })

  it('builds an entry that runs the app binary as node', () => {
    const e = buildServerEntry(launch())
    expect(e.command).toBe('/Apps/Tools Hub')
    expect(e.args).toEqual(['/Apps/out/main/mcp-server.js'])
    expect(e.env.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(JSON.parse(configSnippet(launch())).mcpServers['tools-hub'].command).toBe('/Apps/Tools Hub')
  })

  it('resolves per-platform config paths', () => {
    expect(clientConfigPath('cursor', paths)).toBe(join(home, '.cursor', 'mcp.json'))
    expect(clientConfigPath('claude-desktop', paths)).toContain(join('Library', 'Application Support', 'Claude'))
    expect(clientConfigPath('claude-desktop', { home, platform: 'win32', appData: join(home, 'Roam') })).toBe(
      join(home, 'Roam', 'Claude', 'claude_desktop_config.json')
    )
  })

  it('connects while preserving other servers and settings, then disconnects cleanly', () => {
    const cfgPath = clientConfigPath('cursor', paths)
    mkdirSync(join(home, '.cursor'), { recursive: true })
    writeFileSync(cfgPath, JSON.stringify({ theme: 'dark', mcpServers: { other: { command: 'x' } } }))

    expect(getMcpStatus(paths, launch()).find((c) => c.id === 'cursor')).toMatchObject({ detected: true, connected: false })

    const [res] = connectMcp(['cursor'], paths, launch())
    expect(res.ok).toBe(true)
    const written = JSON.parse(readFileSync(cfgPath, 'utf-8'))
    expect(written.theme).toBe('dark')
    expect(written.mcpServers.other).toEqual({ command: 'x' })
    expect(written.mcpServers['tools-hub'].command).toBe('/Apps/Tools Hub')
    expect(getMcpStatus(paths, launch()).find((c) => c.id === 'cursor')?.connected).toBe(true)

    disconnectMcp(['cursor'], paths)
    const after = JSON.parse(readFileSync(cfgPath, 'utf-8'))
    expect(after.mcpServers['tools-hub']).toBeUndefined()
    expect(after.mcpServers.other).toBeDefined()
  })

  it('creates a missing config file and refuses to overwrite invalid JSON', () => {
    expect(connectMcp(['claude-desktop'], paths, launch())[0].ok).toBe(true)
    expect(existsSync(clientConfigPath('claude-desktop', paths))).toBe(true)

    const bad = clientConfigPath('claude-code', paths)
    writeFileSync(bad, '{ not json')
    expect(connectMcp(['claude-code'], paths, launch())[0].ok).toBe(false)
    expect(readFileSync(bad, 'utf-8')).toBe('{ not json')
  })

  it('connects Codex through config.toml without disturbing other settings', () => {
    const cfgPath = clientConfigPath('codex', paths)
    expect(cfgPath).toBe(join(home, '.codex', 'config.toml'))
    mkdirSync(join(home, '.codex'), { recursive: true })
    const original = 'model = "gpt-5.5"\n\n[plugins."x@y"]\nenabled = true\n\n[mcp_servers.other]\ncommand = "keep-me"\n'
    writeFileSync(cfgPath, original)

    expect(getMcpStatus(paths, launch()).find((c) => c.id === 'codex')).toMatchObject({ detected: true, connected: false })
    expect(connectMcp(['codex'], paths, launch())[0].ok).toBe(true)

    const text = readFileSync(cfgPath, 'utf-8')
    expect(text.startsWith(original.trimEnd())).toBe(true)
    expect(text).toContain('[mcp_servers.tools-hub]')
    expect(text).toContain('command = "/Apps/Tools Hub"')
    expect(text).toContain('ELECTRON_RUN_AS_NODE = "1"')
    expect(getMcpStatus(paths, launch()).find((c) => c.id === 'codex')?.connected).toBe(true)

    // Reconnecting replaces rather than duplicates.
    connectMcp(['codex'], paths, { ...launch(), execPath: '/Apps/New Hub' })
    const again = readFileSync(cfgPath, 'utf-8')
    expect(again.match(/\[mcp_servers\.tools-hub\]/g)).toHaveLength(1)
    expect(again).toContain('/Apps/New Hub')

    disconnectMcp(['codex'], paths)
    expect(readFileSync(cfgPath, 'utf-8')).toBe(original)
  })

  it('escapes Windows paths in Codex TOML and keeps CRLF files CRLF', () => {
    const cfgPath = clientConfigPath('codex', paths)
    mkdirSync(join(home, '.codex'), { recursive: true })
    writeFileSync(cfgPath, 'model = "x"\r\n')
    connectMcp(['codex'], paths, { ...launch(), execPath: 'C:\\Apps\\Tools Hub.exe' })
    const text = readFileSync(cfgPath, 'utf-8')
    expect(text).toContain('command = "C:\\\\Apps\\\\Tools Hub.exe"')
    expect(text.replace(/\r\n/g, '')).not.toContain('\n')
  })
})

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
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
  healMcp,
  type McpLaunch,
  type McpPaths,
} from '../main/services/mcp-config'
import { verifyMcpServer } from '../main/services/mcp-verify'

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
    expect(names).toEqual(expect.arrayContaining(['get_spec', 'list_hosts', 'list_tools', 'create_tool', 'get_tool', 'update_tool', 'validate_tool', 'dev_install', 'publish_tool']))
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
    const { hosts, issues } = parse(await callTool(deps(), 'list_hosts', {}))
    expect(hosts.length).toBeGreaterThan(3)
    expect(hosts.every((h: any) => Array.isArray(h.kinds) && h.kinds.length > 0)).toBe(true)
    expect(issues).toEqual([])
  })

  describe('custom hosts', () => {
    const editor = {
      id: 'my-editor',
      displayName: 'My Editor',
      targets: {
        plugins: { type: 'folder', path: { windows: join('C:', 'nope', 'plugins'), mac: '/nope/plugins' } },
        snippets: { type: 'file', extension: '.json', path: '{home}/.my-editor/snippets' },
      },
    }

    it('create_host writes hosts/<id>.json, exposes new kinds and resolves targets', async () => {
      const res = await callTool(deps(), 'create_host', { host: editor })
      expect(res.isError).toBeUndefined()
      const out = parse(res)
      expect(out.kinds).toEqual(['my-editor-plugins', 'my-editor-snippets'])
      expect(existsSync(join(workspace, 'hosts', 'my-editor.json'))).toBe(true)
      expect(out.resolved.targets.map((t: any) => t.target)).toEqual(['plugins', 'snippets'])

      const { hosts } = parse(await callTool(deps(), 'list_hosts', {}))
      const h = hosts.find((x: any) => x.id === 'my-editor')
      expect(h.custom).toBe(true)
      expect(h.kinds.map((k: any) => k.key)).toContain('my-editor-snippets')
    })

    it('a custom kind can be used with create_tool', async () => {
      await callTool(deps(), 'create_host', { host: editor })
      const res = await callTool(deps(), 'create_tool', { kindKey: 'my-editor-snippets', name: 'Snip' })
      expect(res.isError).toBeUndefined()
      const m = JSON.parse(readFileSync(join(parse(res).toolDir, 'tool.manifest.json'), 'utf-8'))
      expect(m.toolType).toBe('host_tool')
      expect(m.host).toBe('my-editor')
      expect(m.target).toBe('snippets')
    })

    it('create_host rejects bad definitions and built-in ids', async () => {
      expect((await callTool(deps(), 'create_host', { host: { ...editor, id: 'photoshop' } })).isError).toBe(true)
      expect((await callTool(deps(), 'create_host', { host: { id: 'x' } })).isError).toBe(true)
      expect((await callTool(deps(), 'create_host', {})).isError).toBe(true)
      expect(existsSync(join(workspace, 'hosts'))).toBe(false)
    })

    it('create_host with scope personal saves outside the workspace', async () => {
      const res = parse(await callTool(deps(), 'create_host', { host: editor, scope: 'personal' }))
      expect(res.file).toBe(join(userData, 'hosts', 'my-editor.json'))
    })

    it('validate_host checks a draft, a saved host, and reports broken files', async () => {
      const draft = parse(await callTool(deps(), 'validate_host', { host: { ...editor, id: 'Bad Id' } }))
      expect(draft.valid).toBe(false)
      expect(draft.errors.length).toBeGreaterThan(0)

      const ok = parse(await callTool(deps(), 'validate_host', { host: editor }))
      expect(ok.valid).toBe(true)

      await callTool(deps(), 'create_host', { host: editor })
      expect(parse(await callTool(deps(), 'validate_host', { hostId: 'my-editor' })).valid).toBe(true)
      expect((await callTool(deps(), 'validate_host', { hostId: 'ghost' })).isError).toBe(true)

      writeFileSync(join(workspace, 'hosts', 'broken.json'), '{ nope')
      const all = parse(await callTool(deps(), 'validate_host', {}))
      expect(all.hosts.map((h: any) => h.hostId)).toEqual(['my-editor'])
      expect(all.issues.length).toBe(1)
    })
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

  it('get_tool returns the manifest and file contents', async () => {
    const created = parse(await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Readable' }))
    const got = parse(await callTool(deps(), 'get_tool', { toolId: created.toolId }))
    expect(got.manifest.id).toBe(created.toolId)
    expect(got.files.map((f: any) => f.path)).toEqual(expect.arrayContaining(['tool.manifest.json', 'readable.jsx']))
    expect(got.files.find((f: any) => f.path === 'readable.jsx').content).toEqual(expect.any(String))
    expect((await callTool(deps(), 'get_tool', { toolId: 'ghost' })).isError).toBe(true)
  })

  it('update_tool writes files in place, keeps id and version, validates and signals a rescan', async () => {
    const created = parse(await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Changeable' }))
    const before = JSON.parse(readFileSync(join(created.toolDir, 'tool.manifest.json'), 'utf-8'))
    rmSync(join(userData, RESCAN_SIGNAL_FILE), { force: true })

    const res = parse(
      await callTool(deps(), 'update_tool', {
        toolId: created.toolId,
        files: [{ path: 'changeable.jsx', content: '// v2\n' }, { path: 'lib/util.jsx', content: '// util\n' }],
        manifest: { description: 'Now better', id: 'hijack', version: '9.9.9' },
      })
    )
    expect(res.valid).toBe(true)
    expect(res.version).toBe(before.version)
    expect(readFileSync(join(created.toolDir, 'changeable.jsx'), 'utf-8')).toBe('// v2\n')
    expect(readFileSync(join(created.toolDir, 'lib', 'util.jsx'), 'utf-8')).toBe('// util\n')
    const after = JSON.parse(readFileSync(join(created.toolDir, 'tool.manifest.json'), 'utf-8'))
    expect(after.id).toBe(before.id)
    expect(after.version).toBe(before.version)
    expect(after.description).toBe('Now better')
    expect(existsSync(join(userData, RESCAN_SIGNAL_FILE))).toBe(true)
  })

  it('update_tool rejects bad input and paths outside the tool, leaving files untouched', async () => {
    const created = parse(await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Guarded' }))
    const file = join(created.toolDir, 'guarded.jsx')
    const original = readFileSync(file, 'utf-8')

    expect((await callTool(deps(), 'update_tool', { toolId: created.toolId })).isError).toBe(true)
    expect((await callTool(deps(), 'update_tool', { toolId: 'ghost', files: [] })).isError).toBe(true)
    expect((await callTool(deps(), 'update_tool', { toolId: created.toolId, files: [{ path: 'tool.manifest.json', content: '{}' }] })).isError).toBe(true)
    const escape = await callTool(deps(), 'update_tool', {
      toolId: created.toolId,
      files: [{ path: 'guarded.jsx', content: 'changed' }, { path: '../evil.txt', content: 'x' }],
    })
    expect(existsSync(join(workspace, 'evil.txt'))).toBe(false)
    expect(escape.isError ? readFileSync(file, 'utf-8') : parse(escape).skippedPaths).toEqual(escape.isError ? original : ['../evil.txt'])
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

  it('finds the live Claude Desktop config on Windows across install layouts', () => {
    const local = join(home, 'Local')
    const cfg = (...dir: string[]): string => join(...dir, 'claude_desktop_config.json')
    const win: McpPaths = { home, platform: 'win32', appData: join(home, 'Roam'), localAppData: local }
    expect(clientConfigPath('claude-desktop', win)).toBe(cfg(home, 'Roam', 'Claude'))

    // Current Store builds keep everything under Claude-Data; an existing config wins over stale ones.
    const roaming = cfg(home, 'Roam', 'Claude')
    mkdirSync(join(home, 'Roam', 'Claude'), { recursive: true })
    writeFileSync(roaming, '{}')
    const data = join(local, 'Claude-Data', 'claude_abc123')
    mkdirSync(data, { recursive: true })
    writeFileSync(cfg(data), '{}')
    const old = new Date(Date.now() - 60_000)
    utimesSync(roaming, old, old)
    expect(clientConfigPath('claude-desktop', win)).toBe(cfg(data))

    expect(connectMcp(['claude-desktop'], win, launch())[0].ok).toBe(true)
    expect(JSON.parse(readFileSync(cfg(data), 'utf-8')).mcpServers['tools-hub'].command).toBe('/Apps/Tools Hub')
    expect(getMcpStatus(win, launch()).find((c) => c.id === 'claude-desktop')).toMatchObject({ detected: true, connected: true })
  })

  it('flags a moved install as stale and heals only clients that already have an entry', () => {
    connectMcp(['cursor', 'codex'], paths, launch())
    const moved: McpLaunch = { ...launch(), execPath: '/New/Tools Hub', serverScript: '/New/mcp-server.js' }

    const before = getMcpStatus(paths, moved)
    expect(before.find((c) => c.id === 'cursor')).toMatchObject({ connected: false, stale: true })
    expect(before.find((c) => c.id === 'codex')).toMatchObject({ connected: false, stale: true })
    expect(before.find((c) => c.id === 'claude-code')).toMatchObject({ connected: false, stale: false })

    expect(healMcp(paths, moved).sort()).toEqual(['codex', 'cursor'])
    const after = getMcpStatus(paths, moved)
    expect(after.filter((c) => c.connected).map((c) => c.id).sort()).toEqual(['codex', 'cursor'])
    expect(existsSync(clientConfigPath('claude-code', paths))).toBe(false)
    expect(healMcp(paths, moved)).toEqual([])
  })

  it('reports restartNeeded only for clients with an entry that are pending a restart', () => {
    connectMcp(['cursor'], paths, launch())
    const s = getMcpStatus(paths, launch(), new Set(['cursor', 'codex']))
    expect(s.find((c) => c.id === 'cursor')?.restartNeeded).toBe(true)
    expect(s.find((c) => c.id === 'codex')?.restartNeeded).toBe(false)
    expect(s.every((c) => c.restartHint.length > 0)).toBe(true)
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

describe('verifyMcpServer', () => {
  it('handshakes with a working server and reports its tool count', async () => {
    const script = join(root, 'fake-server.js')
    writeFileSync(
      script,
      `process.stdin.on('data', (d) => { for (const l of String(d).split('\\n').filter(Boolean)) { const m = JSON.parse(l);
        if (m.id === 1) console.log(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
        if (m.id === 2) console.log(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { tools: [{}, {}, {}] } })) } })`
    )
    const res = await verifyMcpServer({ command: process.execPath, args: [script], env: {} })
    expect(res).toEqual({ ok: true, toolCount: 3 })
  })

  it('fails clearly when the command is missing or exits', async () => {
    const missing = await verifyMcpServer({ command: join(root, 'nope.exe'), args: [], env: {} })
    expect(missing.ok).toBe(false)
    const exits = join(root, 'exit.js')
    writeFileSync(exits, 'process.exit(3)')
    const res = await verifyMcpServer({ command: process.execPath, args: [exits], env: {} })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('code 3')
  })
})

describe('skill install on connect', () => {
  let home: string
  const paths = (): McpPaths => ({ home, platform: 'darwin' })
  const launch = (): McpLaunch => ({ execPath: '/Apps/Tools Hub', serverScript: '/Apps/out/main/mcp-server.js', userDataDir: userData })
  const skill = (...dir: string[]): string => join(home, ...dir, 'new-hub-tool', 'SKILL.md')

  beforeEach(() => {
    home = join(root, 'home')
    mkdirSync(home, { recursive: true })
  })

  it('installs the user-level skill with the connection and removes it on disconnect', () => {
    connectMcp(['cursor', 'claude-code', 'codex', 'claude-desktop'], paths(), launch())
    for (const dir of [['.cursor', 'skills'], ['.claude', 'skills'], ['.codex', 'skills']]) {
      expect(readFileSync(skill(...dir), 'utf-8').startsWith('---\nname: new-hub-tool')).toBe(true)
    }
    const status = getMcpStatus(paths(), launch())
    expect(status.find((c) => c.id === 'cursor')?.skill).toBe('installed')
    expect(status.find((c) => c.id === 'claude-desktop')?.skill).toBe('unsupported')

    disconnectMcp(['cursor', 'claude-code', 'codex'], paths())
    expect(existsSync(skill('.cursor', 'skills'))).toBe(false)
    expect(existsSync(join(home, '.cursor', 'skills', 'new-hub-tool'))).toBe(false)
  })

  it('never overwrites or deletes a skill the user took over', () => {
    mkdirSync(join(home, '.cursor', 'skills', 'new-hub-tool'), { recursive: true })
    writeFileSync(skill('.cursor', 'skills'), '---\nname: new-hub-tool\n---\nmine\n')
    connectMcp(['cursor'], paths(), launch())
    expect(readFileSync(skill('.cursor', 'skills'), 'utf-8')).toContain('mine')
    expect(getMcpStatus(paths(), launch()).find((c) => c.id === 'cursor')?.skill).toBe('custom')
    disconnectMcp(['cursor'], paths())
    expect(readFileSync(skill('.cursor', 'skills'), 'utf-8')).toContain('mine')
  })
})

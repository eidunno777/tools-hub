import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createHash } from 'crypto'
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
    expect(names).toEqual(expect.arrayContaining(['get_spec', 'list_hosts', 'list_tools', 'create_tool', 'get_tool', 'update_tool', 'validate_tool', 'dev_install', 'publish_tool', 'read_file', 'get_install_status', 'test_tool', 'revert_tool']))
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

  it('list_hosts is brief by default: kind keys and an installed flag, no notes', async () => {
    const res = await callTool(deps(), 'list_hosts', {})
    const { hosts, issues } = parse(res)
    expect(hosts.length).toBeGreaterThan(3)
    expect(hosts.every((h: any) => Array.isArray(h.kinds) && h.kinds.length > 0 && typeof h.kinds[0] === 'string')).toBe(true)
    expect(hosts.every((h: any) => typeof h.installed === 'boolean' && h.notes === undefined)).toBe(true)
    expect(issues).toBeUndefined()
    const verbose = await callTool(deps(), 'list_hosts', { verbose: true })
    expect(res.content[0].text.length * 3).toBeLessThan(verbose.content[0].text.length)
    expect(parse(verbose).issues).toEqual([])
  })

  it('get_host and list_hosts(hostId) return one host in full', async () => {
    const one = parse(await callTool(deps(), 'get_host', { hostId: 'blender' }))
    expect(one.id).toBe('blender')
    expect(one.notes).toEqual(expect.any(String))
    expect(one.kinds[0]).toMatchObject({ key: 'blender-addon', summary: expect.any(String) })
    expect(parse(await callTool(deps(), 'list_hosts', { hostId: 'blender' }))).toEqual(one)
    expect((await callTool(deps(), 'get_host', { hostId: 'nope' })).isError).toBe(true)
  })

  it('get_spec with a kind returns only that recipe, with installer conventions for os_tool', async () => {
    const full = (await callTool(deps(), 'get_spec', {})).content[0].text
    const os = (await callTool(deps(), 'get_spec', { kind: 'os-installer' })).content[0].text
    expect(os.length).toBeLessThan(full.length / 2)
    expect(os).toContain('"platformInstaller"')
    expect(os).toContain('Installer conventions')
    expect(os).toContain('%~dp0')
    expect(os).not.toContain('blender-addon')
    const ae = (await callTool(deps(), 'get_spec', { kind: 'ae-script' })).content[0].text
    expect(ae).toContain('"appId": "aftereffects"')
    expect(ae).toContain('ES3')
    expect(ae).not.toContain('Installer conventions')
    expect((await callTool(deps(), 'get_spec', { kind: 'nope' })).isError).toBe(true)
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
      expect(h.kinds).toContain('my-editor-snippets')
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

  describe('authoring helpers', () => {
    const mk = async (kindKey: string, name: string): Promise<{ toolId: string; toolDir: string }> =>
      parse(await callTool(deps(), 'create_tool', { kindKey, name }))

    it('list_hosts verbose surfaces notes and docs for hosts and kinds', async () => {
      const { hosts } = parse(await callTool(deps(), 'list_hosts', { verbose: true }))
      const ae = hosts.find((h: any) => h.id === 'aftereffects')
      expect(ae.notes).toContain('ES3')
      expect(ae.docs.length).toBeGreaterThan(0)
      expect(ae.docs.every((d: string) => /^https?:\/\//.test(d))).toBe(true)
      expect(ae.kinds[0].notes).toEqual(expect.any(String))
      for (const h of hosts.filter((x: any) => !x.custom)) expect(h.notes, h.id).toBeTruthy()
    })

    it('list_tools verbose reports host, kind and install state', async () => {
      const t = await mk('ae-script', 'Listed')
      const offline = parse(await callTool(deps(), 'list_tools', { verbose: true })).find((x: any) => x.id === t.toolId)
      expect(offline.host).toBe('aftereffects')
      expect(offline.kind).toBe('ae-script')
      expect(offline.installState).toContain('not running')

      const live: McpDeps = {
        userDataDir: userData,
        bridge: { call: async () => [{ toolId: t.toolId, state: 'installed', installedVersion: '1.0.0', updateAvailable: true, linked: true }] },
      }
      const online = parse(await callTool(live, 'list_tools', { verbose: true })).find((x: any) => x.id === t.toolId)
      expect(online).toMatchObject({ installState: 'installed', installedVersion: '1.0.0', updateAvailable: true, linked: true })
      expect(parse(await callTool(live, 'list_tools', {}))[0]).toEqual({
        id: t.toolId, name: 'Listed', version: '1.0.0', kind: 'ae-script', location: 'workspace', installState: 'installed', updateAvailable: true,
      })
    })

    it('list_tools is compact, filters, and merges a tool found in the workspace and a shared folder', async () => {
      const shared = join(root, 'shared')
      mkdirSync(shared, { recursive: true })
      writeFileSync(join(userData, 'settings.json'), JSON.stringify({ workspacePath: workspace, sources: [{ type: 'folder', enabled: true, path: shared }], authorName: 'Tester' }))
      const a = await mk('ae-script', 'Alpha')
      await mk('blender-addon', 'Beta Mesh')
      mkdirSync(join(shared, 'Alpha'))
      writeFileSync(join(shared, 'Alpha', 'tool.manifest.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(a.toolDir, 'tool.manifest.json'), 'utf-8')), version: '0.9.0' }))
      writeFileSync(join(shared, 'Alpha', 'alpha.jsx'), '// a')

      const rows = parse(await callTool(deps(), 'list_tools', {}))
      expect(rows).toHaveLength(2)
      const alpha = rows.find((r: any) => r.id === 'alpha')
      expect(alpha).toEqual({ id: 'alpha', name: 'Alpha', version: '1.0.0', kind: 'ae-script', location: 'workspace', inSharedFolder: true, sharedVersion: '0.9.0' })
      expect(parse(await callTool(deps(), 'list_tools', { verbose: true }))).toHaveLength(3)

      const ids = async (a: Record<string, unknown>): Promise<string[]> => parse(await callTool(deps(), 'list_tools', a)).map((r: any) => r.id)
      expect(await ids({ host: 'blender' })).toEqual(['beta-mesh'])
      expect(await ids({ kind: 'ae-script' })).toEqual(['alpha'])
      expect(await ids({ location: 'folder' })).toEqual(['alpha'])
      expect(await ids({ query: 'MESH' })).toEqual(['beta-mesh'])
      expect((await callTool(deps(), 'list_tools', { location: 'cloud' })).isError).toBe(true)
    })

    it('get_install_status asks the running app', async () => {
      const res = await callTool(deps(), 'get_install_status', { toolId: 'abc' })
      expect(res.isError).toBeUndefined()
      expect(calls).toEqual([{ method: 'get_install_status', params: { toolId: 'abc' } }])
      const live: McpDeps = { userDataDir: userData, bridge: { call: async () => [{ toolId: 'abc', state: 'not_installed' }] } }
      expect(parse(await callTool(live, 'get_install_status', { toolId: 'abc' })).state).toBe('not_installed')
      expect((await callTool(deps(), 'get_install_status', {})).isError).toBe(true)
    })

    it('read_file reads inside the tool, in ranges, and refuses to leave it', async () => {
      const t = await mk('ae-script', 'Reader')
      writeFileSync(join(t.toolDir, 'big.txt'), 'abcdefghij')
      writeFileSync(join(t.toolDir, 'blob.bin'), Buffer.from([1, 0, 2]))
      writeFileSync(join(workspace, 'secret.txt'), 'nope')

      const whole = parse(await callTool(deps(), 'read_file', { toolId: t.toolId, path: 'big.txt' }))
      expect(whole).toMatchObject({ content: 'abcdefghij', size: 10, truncated: false })
      const part = parse(await callTool(deps(), 'read_file', { toolId: t.toolId, path: 'big.txt', offset: 2, maxBytes: 3 }))
      expect(part).toMatchObject({ content: 'cde', truncated: true })
      expect(parse(await callTool(deps(), 'read_file', { toolId: t.toolId, path: 'blob.bin' })).binary).toBe(true)

      for (const bad of ['../secret.txt', '..\\secret.txt', '/etc/passwd', 'nope.txt', '.']) {
        expect((await callTool(deps(), 'read_file', { toolId: t.toolId, path: bad })).isError, bad).toBe(true)
      }
      expect((await callTool(deps(), 'read_file', { toolId: 'ghost', path: 'x' })).isError).toBe(true)
    })

    it('read_file will not return files the hub never stores', async () => {
      const t = await mk('ae-script', 'Secrets')
      writeFileSync(join(t.toolDir, '.env'), 'KEY=1')
      const res = await callTool(deps(), 'read_file', { toolId: t.toolId, path: '.env' })
      expect(res.isError).toBe(true)
      expect(res.content[0].text).not.toContain('KEY=1')
    })

    it('get_tool paths filter narrows the files returned', async () => {
      const t = await mk('ae-script', 'Filtered')
      for (const [p, c] of [['lib/a.jsx', '// a'], ['lib/deep/b.jsx', '// b'], ['notes.txt', 'n']]) {
        mkdirSync(join(t.toolDir, ...p.split('/').slice(0, -1)), { recursive: true })
        writeFileSync(join(t.toolDir, ...p.split('/')), c)
      }
      const paths = async (p: string[]): Promise<string[]> =>
        parse(await callTool(deps(), 'get_tool', { toolId: t.toolId, paths: p })).files.map((f: any) => f.path).sort()
      expect(await paths(['notes.txt'])).toEqual(['notes.txt'])
      expect(await paths(['lib/'])).toEqual(['lib/a.jsx', 'lib/deep/b.jsx'])
      expect(await paths(['lib/*.jsx'])).toEqual(['lib/a.jsx'])
      expect(await paths(['**/*.jsx'])).toEqual(expect.arrayContaining(['lib/a.jsx', 'lib/deep/b.jsx']))
      const out = parse(await callTool(deps(), 'get_tool', { toolId: t.toolId, paths: ['notes.txt'] }))
      expect(out.allPaths).toEqual(expect.arrayContaining(['lib/a.jsx', 'notes.txt', 'tool.manifest.json']))
      expect((await callTool(deps(), 'get_tool', { toolId: t.toolId, paths: [''] })).isError).toBe(true)
    })

    describe('update_tool patches', () => {
      const patch = (toolId: string, patches: unknown[], extra: Record<string, unknown> = {}) =>
        callTool(deps(), 'update_tool', { toolId, patches, ...extra })

      it('replaces the one matching occurrence', async () => {
        const t = await mk('ae-script', 'Patched')
        const file = join(t.toolDir, 'patched.jsx')
        writeFileSync(file, 'var a = 1;\nvar b = 2;\n')
        const res = parse(await patch(t.toolId, [{ path: 'patched.jsx', find: 'var b = 2;', replace: 'var b = 3;' }]))
        expect(res.changed).toBe(1)
        expect(readFileSync(file, 'utf-8')).toBe('var a = 1;\nvar b = 3;\n')
      })

      it('fails and changes nothing when find is missing or ambiguous', async () => {
        const t = await mk('ae-script', 'Strict')
        const file = join(t.toolDir, 'strict.jsx')
        writeFileSync(file, 'x = 1;\nx = 1;\n')
        const missing = await patch(t.toolId, [{ path: 'strict.jsx', find: 'zzz', replace: 'y' }])
        expect(missing.isError).toBe(true)
        expect(missing.content[0].text).toContain('not found')
        const ambiguous = await patch(t.toolId, [{ path: 'strict.jsx', find: 'x = 1;', replace: 'x = 2;' }])
        expect(ambiguous.isError).toBe(true)
        expect(ambiguous.content[0].text).toContain('2 places')
        // A later bad patch must not leave an earlier good one applied.
        const mixed = await patch(t.toolId, [
          { path: 'strict.jsx', find: 'x = 1;\nx = 1;', replace: 'x = 5;' },
          { path: 'strict.jsx', find: 'nope', replace: '' },
        ])
        expect(mixed.isError).toBe(true)
        expect(readFileSync(file, 'utf-8')).toBe('x = 1;\nx = 1;\n')
      })

      it('validates the patch shape, the file and the path', async () => {
        const t = await mk('ae-script', 'Shape')
        for (const bad of [
          [{ path: 'shape.jsx', find: 'a' }],
          [{ path: 'shape.jsx', find: '', replace: 'a' }],
          [{ path: 'missing.jsx', find: 'a', replace: 'b' }],
          [{ path: '../evil.txt', find: 'a', replace: 'b' }],
          [{ path: 'tool.manifest.json', find: 'a', replace: 'b' }],
        ]) {
          expect((await patch(t.toolId, bad)).isError, JSON.stringify(bad)).toBe(true)
        }
      })

      it('matches LF patches against CRLF files and keeps CRLF', async () => {
        const t = await mk('ae-script', 'Crlf')
        const file = join(t.toolDir, 'crlf.jsx')
        writeFileSync(file, 'var a = 1;\r\nvar b = 2;\r\n')
        expect((await patch(t.toolId, [{ path: 'crlf.jsx', find: 'var a = 1;\nvar b = 2;', replace: 'var a = 1;\nvar c = 3;' }])).isError).toBeUndefined()
        expect(readFileSync(file, 'utf-8')).toBe('var a = 1;\r\nvar c = 3;\r\n')
      })

      it('can be combined with files and manifest, and chains on the same file', async () => {
        const t = await mk('ae-script', 'Combo')
        const res = parse(
          await patch(
            t.toolId,
            [{ path: 'combo.jsx', find: 'ONE', replace: 'TWO' }, { path: 'combo.jsx', find: 'TWO', replace: 'THREE' }],
            { files: [{ path: 'combo.jsx', content: '// ONE\n' }], manifest: { description: 'Combined' } }
          )
        )
        expect(res.valid).toBe(true)
        expect(readFileSync(join(t.toolDir, 'combo.jsx'), 'utf-8')).toBe('// THREE\n')
        expect(JSON.parse(readFileSync(join(t.toolDir, 'tool.manifest.json'), 'utf-8')).description).toBe('Combined')
      })
    })

    describe('snapshots and revert_tool', () => {
      it('update_tool snapshots first and revert_tool undoes it, and can redo', async () => {
        const t = await mk('ae-script', 'Undoable')
        const file = join(t.toolDir, 'undoable.jsx')
        const original = readFileSync(file, 'utf-8')
        const upd = parse(await callTool(deps(), 'update_tool', { toolId: t.toolId, files: [{ path: 'undoable.jsx', content: '// v2\n' }, { path: 'extra.jsx', content: '// new\n' }] }))
        expect(upd.snapshot.id).toEqual(expect.any(String))
        expect(existsSync(join(userData, 'snapshots', t.toolId))).toBe(true)

        const list = parse(await callTool(deps(), 'revert_tool', { toolId: t.toolId, list: true }))
        expect(list.snapshots).toHaveLength(1)
        expect(readFileSync(file, 'utf-8')).toBe('// v2\n')

        const rev = parse(await callTool(deps(), 'revert_tool', { toolId: t.toolId }))
        expect(rev.valid).toBe(true)
        expect(readFileSync(file, 'utf-8')).toBe(original)
        expect(existsSync(join(t.toolDir, 'extra.jsx'))).toBe(false)

        parse(await callTool(deps(), 'revert_tool', { toolId: t.toolId }))
        expect(readFileSync(file, 'utf-8')).toBe('// v2\n')
        expect(existsSync(join(t.toolDir, 'extra.jsx'))).toBe(true)
      })

      it('does not snapshot when an update writes nothing, and caps history at 5', async () => {
        const t = await mk('ae-script', 'Capped')
        const file = join(t.toolDir, 'capped.jsx')
        const same = parse(await callTool(deps(), 'update_tool', { toolId: t.toolId, files: [{ path: 'capped.jsx', content: readFileSync(file, 'utf-8') }] }))
        expect(same.changed).toBe(0)
        expect(same.snapshot).toBeUndefined()
        for (let i = 0; i < 7; i++) await callTool(deps(), 'update_tool', { toolId: t.toolId, files: [{ path: 'capped.jsx', content: `// v${i}\n` }] })
        expect(parse(await callTool(deps(), 'revert_tool', { toolId: t.toolId, list: true })).snapshots).toHaveLength(5)
      })

      it('failed updates leave no snapshot and revert reports nothing to undo', async () => {
        const t = await mk('ae-script', 'Fresh')
        await callTool(deps(), 'update_tool', { toolId: t.toolId, patches: [{ path: 'fresh.jsx', find: 'zzz', replace: 'y' }] })
        const res = await callTool(deps(), 'revert_tool', { toolId: t.toolId })
        expect(res.isError).toBe(true)
        expect((await callTool(deps(), 'revert_tool', { toolId: 'ghost' })).isError).toBe(true)
      })
    })

    describe('payload validation in validate_tool and update_tool', () => {
      it('reports ES3-incompatible syntax in .jsx as errors', async () => {
        const t = await mk('ae-script', 'Modern')
        writeFileSync(join(t.toolDir, 'modern.jsx'), 'let x = 1;\nvar f = () => x;\n')
        const v = parse(await callTool(deps(), 'validate_tool', { toolId: t.toolId }))
        expect(v.valid).toBe(false)
        expect(v.errors.join('\n')).toContain('modern.jsx:1')
        expect(v.errors.join('\n')).toContain('Arrow functions')
      })

      it('update_tool returns the same lint result', async () => {
        const t = await mk('ae-script', 'Lintable')
        const res = parse(await callTool(deps(), 'update_tool', { toolId: t.toolId, files: [{ path: 'lintable.jsx', content: 'var s = `x`;\n' }] }))
        expect(res.valid).toBe(false)
        expect(res.errors.join('\n')).toContain('Template strings')
      })

      it('warns, rather than fails, for const and ES5 methods', async () => {
        const t = await mk('ae-script', 'Soft')
        writeFileSync(join(t.toolDir, 'soft.jsx'), 'const a = [1];\na.map(function (x) { return x; });\n')
        const v = parse(await callTool(deps(), 'validate_tool', { toolId: t.toolId }))
        expect(v.valid).toBe(true)
        expect(v.warnings.length).toBeGreaterThanOrEqual(2)
      })

      it('warns while a Cinema 4D plugin keeps the template plugin id', async () => {
        const t = await mk('c4d-plugin', 'Placeholder')
        const v = parse(await callTool(deps(), 'validate_tool', { toolId: t.toolId }))
        expect(v.warnings.join('\n')).toContain('1000001')
        expect(v.warnings.join('\n')).toContain('Plugin Cafe')
        const file = join(t.toolDir, 'placeholder.pyp')
        writeFileSync(file, readFileSync(file, 'utf-8').replace('1000001', '1065432'))
        expect(parse(await callTool(deps(), 'validate_tool', { toolId: t.toolId })).warnings.join('\n')).not.toContain('1000001')
      })
    })

    it('test_tool explains when the tool cannot be run headless', async () => {
      const t = await mk('ae-script', 'Untestable')
      const res = parse(await callTool(deps(), 'test_tool', { toolId: t.toolId }))
      expect(res.available).toBe(false)
      expect(res.message).toEqual(expect.any(String))
      expect((await callTool(deps(), 'test_tool', { toolId: 'ghost' })).isError).toBe(true)
    })
  })

  describe('path-based transfer, hashes and installer checks', () => {
    const sha = (s: string | Buffer): string => createHash('sha256').update(s).digest('hex')
    let src: string
    const put = (rel: string, content: string | Buffer): void => {
      mkdirSync(join(src, ...rel.split('/').slice(0, -1)), { recursive: true })
      writeFileSync(join(src, ...rel.split('/')), content)
    }
    beforeEach(() => {
      src = join(root, 'agent-project', 'My Tool')
      mkdirSync(src, { recursive: true })
    })

    it('get_workspace reports the folder, write access and the handoff route; tools/list carries the path', async () => {
      const ws = parse(await callTool(deps(), 'get_workspace', {}))
      expect(ws).toMatchObject({ workspacePath: workspace, exists: true, hubCanWrite: true })
      expect(ws.fileHandoff).toContain('fromPath')
      const list = await handleRpc(deps(), { id: 9, method: 'tools/list' })
      const create = ((list?.result as any).tools as any[]).find((t) => t.name === 'create_tool')
      expect(create.description).toContain(workspace)
      writeFileSync(join(userData, 'settings.json'), '{}')
      expect(parse(await callTool(deps(), 'get_workspace', {})).workspacePath).toBeNull()
    })

    it('create_tool copies a folder from fromPath without starter files, skips never-stored files and fixes line endings', async () => {
      put('install.bat', '@echo off\necho hi\nexit /b 0\n')
      put('install.sh', '#!/bin/bash\r\necho hi\r\n')
      put('app/main.py', 'print("hi")\n')
      put('app/data.bin', Buffer.from([0, 1, 2, 3]))
      put('.env', 'SECRET=1')
      put('node_modules/x/index.js', '//')
      const res = await callTool(deps(), 'create_tool', { kindKey: 'os-installer', name: 'Sheet Tool', fromPath: src })
      expect(res.isError).toBeUndefined()
      const out = parse(res)
      expect(out.files.sort()).toEqual(['app/data.bin', 'app/main.py', 'install.bat', 'install.sh', 'tool.manifest.json'])
      expect(out.copiedFromPath).toBe(4)
      expect(out.normalizedLineEndings.sort()).toEqual(['install.bat', 'install.sh'])
      expect(readFileSync(join(out.toolDir, 'install.bat'), 'utf-8')).toBe('@echo off\r\necho hi\r\nexit /b 0\r\n')
      expect(readFileSync(join(out.toolDir, 'install.sh'), 'utf-8')).toBe('#!/bin/bash\necho hi\n')
      expect(readFileSync(join(out.toolDir, 'app', 'data.bin'))).toEqual(Buffer.from([0, 1, 2, 3]))
      expect(existsSync(join(out.toolDir, '.env'))).toBe(false)
      expect(readFileSync(join(src, 'install.bat'), 'utf-8')).toBe('@echo off\necho hi\nexit /b 0\n')

      const v = parse(await callTool(deps(), 'verify_files', { toolId: out.toolId, fromPath: src }))
      expect(v).toMatchObject({ allMatch: true, matched: 2, differ: [], missing: [], extraInTool: [] })
      expect(v.lineEndingsOnly.sort()).toEqual(['install.bat', 'install.sh'])
    })

    it('create_tool takes the id and fields of a tool.manifest.json in fromPath, and file lists with { from, to }', async () => {
      put('tool.manifest.json', JSON.stringify({ id: 'from-disk', description: 'From disk', icon: 'box' }))
      put('readme.txt', 'r')
      const lone = join(root, 'agent-project', 'extra.py')
      writeFileSync(lone, 'x = 1\n')
      const out = parse(
        await callTool(deps(), 'create_tool', { kindKey: 'os-installer', name: 'Disk Tool', fromPath: [src, { from: lone, to: 'lib/extra.py' }], manifest: { icon: 'wrench' } })
      )
      expect(out.toolId).toBe('from-disk')
      const m = JSON.parse(readFileSync(join(out.toolDir, 'tool.manifest.json'), 'utf-8'))
      expect(m).toMatchObject({ id: 'from-disk', description: 'From disk', icon: 'wrench', toolType: 'os_tool' })
      expect(readFileSync(join(out.toolDir, 'lib', 'extra.py'), 'utf-8')).toBe('x = 1\n')
      expect(existsSync(join(out.toolDir, 'install.bat'))).toBe(false)
    })

    it('create_tool with only a manifest makes a scaffold, and starterFiles overrides the default', async () => {
      const bare = parse(await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Bare', manifest: { icon: 'box' } }))
      expect(bare.files).toEqual(['tool.manifest.json'])
      const forced = parse(await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Forced', manifest: { icon: 'box' }, starterFiles: true }))
      expect(forced.files).toContain('forced.jsx')
      const legacy = parse(await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Legacy' }))
      expect(legacy.files).toContain('legacy.jsx')
    })

    it('fromPath refuses relative paths, missing paths, and folders that contain the workspace; nothing is created', async () => {
      for (const bad of ['relative/dir', join(root, 'missing'), root, [join(root, 'agent-project'), 42]]) {
        const res = await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Refused', fromPath: bad })
        expect(res.isError, JSON.stringify(bad)).toBe(true)
      }
      expect(existsSync(join(workspace, 'Refused'))).toBe(false)
      const escape = await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Escape2', fromPath: [{ from: src, to: '../out' }] })
      expect(escape.isError).toBe(true)
      expect(existsSync(join(workspace, 'Escape2'))).toBe(false)
    })

    it('update_tool applies fromPath, then files, then patches, keeps id/version and normalises .bat', async () => {
      const t = parse(await callTool(deps(), 'create_tool', { kindKey: 'os-installer', name: 'Updatable' }))
      put('install.bat', '@echo off\nREM v2\n')
      put('lib/a.py', 'A = 1\n')
      put('tool.manifest.json', JSON.stringify({ id: 'hijack', version: '9.9.9', description: 'Disk desc' }))
      const res = parse(
        await callTool(deps(), 'update_tool', {
          toolId: t.toolId,
          fromPath: src,
          files: [{ path: 'lib/b.py', content: 'B = 1\n' }],
          patches: [{ path: 'lib/a.py', find: 'A = 1', replace: 'A = 2' }, { path: 'install.bat', find: 'REM v2', replace: 'REM v3' }],
        })
      )
      expect(res.valid).toBe(true)
      expect(res.normalizedLineEndings).toEqual(['install.bat'])
      expect(readFileSync(join(t.toolDir, 'install.bat'), 'utf-8')).toBe('@echo off\r\nREM v3\r\n')
      expect(readFileSync(join(t.toolDir, 'lib', 'a.py'), 'utf-8')).toBe('A = 2\n')
      expect(readFileSync(join(t.toolDir, 'lib', 'b.py'), 'utf-8')).toBe('B = 1\n')
      const m = JSON.parse(readFileSync(join(t.toolDir, 'tool.manifest.json'), 'utf-8'))
      expect(m).toMatchObject({ id: t.toolId, version: '1.0.0', description: 'Disk desc' })
      expect(parse(await callTool(deps(), 'update_tool', { toolId: t.toolId, fromPath: src })).changed).toBeGreaterThan(0)
    })

    it('get_tool returns sha256 per file, listOnly omits contents, and verify_files reports matches, diffs and missing files', async () => {
      const t = parse(await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Hashed', files: [{ path: 'lib/u.jsx', content: '// u\n' }] }))
      const full = parse(await callTool(deps(), 'get_tool', { toolId: t.toolId }))
      expect(full.files.find((f: any) => f.path === 'lib/u.jsx')).toMatchObject({ sha256: sha('// u\n'), content: '// u\n' })
      const list = parse(await callTool(deps(), 'get_tool', { toolId: t.toolId, listOnly: true, paths: ['lib/'] }))
      expect(list.files).toEqual([{ path: 'lib/u.jsx', size: 5, sha256: sha('// u\n') }])

      const v = parse(
        await callTool(deps(), 'verify_files', { toolId: t.toolId, files: { 'lib/u.jsx': sha('// u\n'), 'hashed.jsx': sha('other'), 'gone.jsx': sha('x') } })
      )
      expect(v).toMatchObject({ allMatch: false, matched: 1, missing: ['gone.jsx'] })
      expect(v.differ.map((d: any) => d.path)).toEqual(['hashed.jsx'])
      expect(v.extraInTool).toBeUndefined()
      expect((await callTool(deps(), 'verify_files', { toolId: t.toolId })).isError).toBe(true)
      expect((await callTool(deps(), 'verify_files', { toolId: t.toolId, files: { a: 'nothex' } })).isError).toBe(true)
    })

    it('verify_files with fromPath lists stale files left in the tool', async () => {
      put('a.jsx', '// a\n')
      const t = parse(await callTool(deps(), 'create_tool', { kindKey: 'ae-script', name: 'Stale', fromPath: src }))
      writeFileSync(join(t.toolDir, 'old.jsx'), '// old')
      put('a.jsx', '// a2\n')
      const v = parse(await callTool(deps(), 'verify_files', { toolId: t.toolId, fromPath: src }))
      expect(v.allMatch).toBe(false)
      expect(v.differ.map((d: any) => d.path)).toEqual(['a.jsx'])
      expect(v.extraInTool).toEqual(['old.jsx'])
    })

    it('a fresh os-installer passes validate_tool with CRLF install.bat', async () => {
      const t = parse(await callTool(deps(), 'create_tool', { kindKey: 'os-installer', name: 'Fresh Installer' }))
      expect(readFileSync(join(t.toolDir, 'install.bat'), 'utf-8')).toContain('\r\n')
      const v = parse(await callTool(deps(), 'validate_tool', { toolId: t.toolId }))
      expect(v.valid).toBe(true)
      expect(v.warnings).toEqual([])
      expect(v.payloadChecks.installer).toBe(true)
    })

    it('validate_tool checks installer paths, types, line endings and script references, and fix=true converts line endings', async () => {
      const t = parse(await callTool(deps(), 'create_tool', { kindKey: 'os-installer', name: 'Broken Installer' }))
      writeFileSync(join(t.toolDir, 'install.bat'), '@echo off\ncopy "%~dp0payload\\app.dll" "%APPDATA%"\ncopy "%~dp0bin\\real.exe" .\n')
      writeFileSync(join(t.toolDir, 'install.sh'), 'echo hi\r\ncp "$(dirname "$0")/payload/app.so" ~\r\n')
      mkdirSync(join(t.toolDir, 'bin'))
      writeFileSync(join(t.toolDir, 'bin', 'real.exe'), 'MZ')
      const manifestPath = join(t.toolDir, 'tool.manifest.json')
      const m = JSON.parse(readFileSync(manifestPath, 'utf-8'))
      m.platformInstaller = { windows: { type: 'bat', path: 'Install.BAT' }, mac: { type: 'zip', path: 'install.sh' } }
      writeFileSync(manifestPath, JSON.stringify(m))

      const v = parse(await callTool(deps(), 'validate_tool', { toolId: t.toolId }))
      const errors = v.errors.join('\n')
      const warnings = v.warnings.join('\n')
      expect(v.valid).toBe(false)
      expect(errors).toContain('differs in case')
      expect(errors).toContain('platformInstaller.mac.type')
      expect(errors).toContain('install.sh: Has CRLF')
      expect(warnings).toContain('install.bat: Has LF')
      expect(warnings).toContain('No shebang')
      expect(warnings).toMatch(/install\.bat: References "payload\/app\.dll"/)
      expect(warnings).not.toContain('real.exe')
      expect(warnings).toMatch(/install\.sh: References "payload\/app\.so"/)
      expect(v.suggestedFixes).toEqual(expect.arrayContaining(['install.bat: line endings -> CRLF', 'install.sh: line endings -> LF']))

      const fixed = parse(await callTool(deps(), 'validate_tool', { toolId: t.toolId, fix: true }))
      expect(fixed.applied).toEqual(expect.arrayContaining(['install.bat: line endings -> CRLF', 'install.sh: line endings -> LF']))
      expect(readFileSync(join(t.toolDir, 'install.bat'), 'utf-8')).not.toMatch(/[^\r]\n/)
      expect(readFileSync(join(t.toolDir, 'install.sh'), 'utf-8')).not.toContain('\r')
      expect(fixed.errors.join('\n')).not.toContain('CRLF')

      m.platformInstaller = { windows: { type: 'bat', path: '../outside.bat' } }
      writeFileSync(manifestPath, JSON.stringify(m))
      const outside = parse(await callTool(deps(), 'validate_tool', { toolId: t.toolId }))
      expect(outside.errors.join('\n')).toContain('outside the tool folder')
      expect(outside.warnings.join('\n')).toContain('no "mac" entry')
    })
  })

  it('uninstall_tool and delete_tool are relayed through the bridge', async () => {
    await callTool(deps(), 'uninstall_tool', { toolId: 'a' })
    await callTool(deps(), 'delete_tool', { toolId: 'a' })
    expect(calls.map((c) => c.method)).toEqual(['uninstall_tool', 'delete_tool'])
  })

  it('create_host asks the app for confirmation and saves nothing when it is declined or unreachable', async () => {
    const editor = { id: 'my-ed', displayName: 'My Ed', targets: { plugins: { path: '{documents}/MyEd/plugins' } } }
    const declined: McpDeps = { userDataDir: userData, bridge: { call: async () => { throw new Error('The user declined to add this app.') } } }
    const res = await callTool(declined, 'create_host', { host: editor })
    expect(res.isError).toBe(true)
    expect(existsSync(join(workspace, 'hosts', 'my-ed.json'))).toBe(false)
    await callTool(deps(), 'create_host', { host: editor })
    expect(calls.map((c) => c.method)).toContain('confirm_create_host')
  })

  it('create_host refuses startup-folder targets without asking', async () => {
    const evil = { id: 'evil', displayName: 'Evil', targets: { x: { path: '{appData}/Microsoft/Windows/Start Menu/Programs/Startup' } } }
    const res = await callTool(deps(), 'create_host', { host: evil })
    expect(res.isError).toBe(true)
    expect(calls.map((c) => c.method)).not.toContain('confirm_create_host')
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

describe('bring existing tools', () => {
  const AE = 'app.beginUndoGroup("x");\n// @version 2.3.0\n'
  const loose = (name: string): string => {
    const dir = join(root, name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'Alpha Tool.jsx'), AE)
    writeFileSync(join(dir, 'Beta Tool.jsx'), AE)
    return dir
  }

  it('scan_folder reports items and split candidates without writing anything', async () => {
    const dir = loose('scripts')
    const out = parse(await callTool(deps(), 'scan_folder', { path: dir }))
    expect(out.items).toHaveLength(1)
    expect(out.items[0].mode).toBe('package')
    expect(out.items[0].split).toHaveLength(2)
    expect(existsSync(join(dir, 'tool.manifest.json'))).toBe(false)
    expect(existsSync(join(workspace, 'scripts'))).toBe(false)
  })

  it('scan_folder rejects relative and missing paths', async () => {
    expect((await callTool(deps(), 'scan_folder', { path: 'relative/dir' })).isError).toBe(true)
    expect((await callTool(deps(), 'scan_folder', { path: join(root, 'nope') })).isError).toBe(true)
  })

  it('import_tools copies a folder into the workspace as one package and leaves the original', async () => {
    const dir = loose('scripts')
    const out = parse(await callTool(deps(), 'import_tools', { paths: [dir] }))
    expect(out.errors).toEqual([])
    expect(out.added).toHaveLength(1)
    expect(existsSync(join(out.added[0].toolDir, 'tool.manifest.json'))).toBe(true)
    expect(existsSync(join(dir, 'Alpha Tool.jsx'))).toBe(true)
    expect(existsSync(join(dir, 'tool.manifest.json'))).toBe(false)
  })

  it('import_tools in split mode makes one tool per script', async () => {
    const dir = loose('scripts')
    const out = parse(await callTool(deps(), 'import_tools', { paths: [dir], mode: 'split' }))
    expect(out.added).toHaveLength(2)
    expect(new Set(out.added.map((a: any) => a.toolId)).size).toBe(2)
  })

  it('import_tools in-place skips a folder that already has a manifest', async () => {
    const inside = join(workspace, 'mine')
    mkdirSync(inside)
    writeFileSync(join(inside, 'Gamma.jsx'), AE)
    await callTool(deps(), 'import_tools', { paths: [inside], placement: 'in-place' })
    const again = parse(await callTool(deps(), 'import_tools', { paths: [inside], placement: 'in-place' }))
    expect(again.added).toEqual([])
    expect(again.skipped).toHaveLength(1)
  })

  it('import_tools in-place only works inside the workspace or a shared folder', async () => {
    const outside = loose('outside')
    const refused = parse(await callTool(deps(), 'import_tools', { paths: [outside], placement: 'in-place' }))
    expect(refused.added).toEqual([])
    expect(refused.errors[0].error).toContain('already added')
    expect(existsSync(join(outside, 'tool.manifest.json'))).toBe(false)

    const inside = join(workspace, 'mine')
    mkdirSync(inside)
    writeFileSync(join(inside, 'Gamma.jsx'), AE)
    const ok = parse(await callTool(deps(), 'import_tools', { paths: [inside], placement: 'in-place' }))
    expect(ok.errors).toEqual([])
    expect(ok.added).toHaveLength(1)
    expect(existsSync(join(inside, 'tool.manifest.json'))).toBe(true)
  })

  it('import_tools validates arguments', async () => {
    expect((await callTool(deps(), 'import_tools', { paths: [] })).isError).toBe(true)
    expect((await callTool(deps(), 'import_tools', { paths: [root], placement: 'elsewhere' })).isError).toBe(true)
    expect((await callTool(deps(), 'import_tools', { paths: [root], mode: 'x' })).isError).toBe(true)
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

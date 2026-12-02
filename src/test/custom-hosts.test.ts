import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir, homedir } from 'os'
import { join } from 'path'
import { validateHostDef, hostDefToKinds, targetNeedsVersion, type HostDef } from '../shared/host-defs'
import { allKinds, getKind, setCustomKinds } from '../shared/tool-kinds'
import { getAdapter, resolveHostToolDir, setCustomAdapters } from '../main/hosts/registry'
import {
  createDeclarativeAdapter,
  deleteHostFile,
  expandHostPath,
  hostsSnapshot,
  pathToTemplate,
  saveHostDef,
  testHostDef,
} from '../main/hosts/custom-hosts'

const editor = (over: Record<string, unknown> = {}): HostDef =>
  ({
    id: 'my-editor',
    displayName: 'My Editor',
    targets: { plugins: { path: '{home}/.my-editor/plugins' } },
    ...over,
  }) as HostDef

let root: string
let userData: string
let workspace: string
let shared: string

const settings = (extra: Record<string, unknown> = {}) => ({ workspacePath: workspace, sources: [], ...extra })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-hosts-'))
  userData = join(root, 'userData')
  workspace = join(root, 'workspace')
  shared = join(root, 'shared')
  for (const d of [userData, workspace, shared]) mkdirSync(d, { recursive: true })
})
afterEach(() => {
  setCustomAdapters([])
  setCustomKinds([])
  rmSync(root, { recursive: true, force: true })
})

describe('validateHostDef', () => {
  it('accepts a minimal host', () => {
    expect(validateHostDef(editor()).errors).toEqual([])
  })

  it.each([
    ['bad id', { id: 'My Editor' }],
    ['built-in id', { id: 'photoshop' }],
    ['no name', { displayName: '' }],
    ['unknown field', { nope: 1 }],
    ['bad color', { color: 'red' }],
    ['no targets', { targets: {} }],
    ['relative path', { targets: { a: { path: 'plugins' } } }],
    ['dot-dot path', { targets: { a: { path: '{home}/../x' } } }],
    ['unknown variable', { targets: { a: { path: '{nope}/x' } } }],
    ['file without extension', { targets: { a: { type: 'file', path: '{home}/x' } } }],
    ['extension on folder', { targets: { a: { extension: '.py', path: '{home}/x' } } }],
    ['bad regex', { detect: { match: '(' }, targets: { a: { path: '{home}/x' } } }],
    ['absolute starter path', { targets: { a: { path: '{home}/x', starter: [{ path: '/etc/x', content: '' }] } } }],
  ])('rejects %s', (_n, over) => {
    expect(validateHostDef(editor(over)).def).toBeUndefined()
  })

  it('rejects non-objects', () => {
    expect(validateHostDef(null).errors.length).toBe(1)
    expect(validateHostDef([]).errors.length).toBe(1)
  })

  it('treats {installPath} and {version} targets as version-specific', () => {
    const def = editor({
      detect: { scan: ['/Apps'] },
      targets: { a: { path: '{installPath}/x' }, b: { path: '{home}/y' } },
    })
    expect(validateHostDef(def).errors).toEqual([])
    expect(targetNeedsVersion(def.targets.a)).toBe(true)
    expect(targetNeedsVersion(def.targets.b)).toBe(false)
  })

  it('allows {installPath} without detect (the user picks the app folder)', () => {
    expect(validateHostDef(editor({ targets: { a: { path: '{installPath}/x' } } })).errors).toEqual([])
  })
})

describe('hostDefToKinds', () => {
  it('makes one host_tool kind per target', () => {
    const kinds = hostDefToKinds(
      editor({
        targets: {
          plugins: { path: '{home}/p' },
          snippets: { type: 'file', extension: '.json', path: '{home}/s' },
        },
      })
    )
    expect(kinds.map((k) => k.key)).toEqual(['my-editor-plugins', 'my-editor-snippets'])
    expect(kinds[0]).toMatchObject({ hostId: 'my-editor', toolType: 'host_tool', manifest: { host: 'my-editor', target: 'plugins', folderName: '{id}' } })
    expect(kinds[1]).toMatchObject({ fileName: '{id}.json', detection: { method: 'file_exists', relativePath: '{id}.json' } })
  })
})

describe('declarative adapter', () => {
  it('expands variables and ~, and refuses unknown targets', () => {
    expect(expandHostPath('~/x')).toBe(join(homedir(), 'x'))
    expect(expandHostPath('{home}/x')).toBe(join(homedir(), 'x'))
    expect(expandHostPath('{version}/x')).toBeNull()

    const a = createDeclarativeAdapter(editor())
    expect(a.resolveTarget('plugins', { version: '', installPath: '' })).toBe(join(homedir(), '.my-editor', 'plugins'))
    expect(a.resolveTarget('nope', { version: '', installPath: '' })).toBeNull()
  })

  it('detects versioned installs from a scan folder and resolves into them', async () => {
    const apps = join(root, 'apps')
    mkdirSync(join(apps, 'Studio 2.5'), { recursive: true })
    mkdirSync(join(apps, 'Studio 10.1'), { recursive: true })
    mkdirSync(join(apps, 'Other'), { recursive: true })
    const def = editor({
      detect: { scan: [apps], match: '^Studio', version: '(\\d+(?:\\.\\d+)*)' },
      targets: { scripts: { path: '{installPath}/Scripts' } },
    })
    const a = createDeclarativeAdapter(def)
    const installs = await a.detect()
    expect(installs.map((i) => i.version)).toEqual(['10.1', '2.5'])
    expect(a.resolveTarget('scripts', installs[0])).toBe(join(apps, 'Studio 10.1', 'Scripts'))
  })

  it('detects by existence and honours "exists" fallbacks', async () => {
    const marker = join(root, '.my-editor')
    const def = editor({ detect: { exists: [marker] } })
    expect(await createDeclarativeAdapter(def).detect()).toEqual([])
    mkdirSync(marker)
    expect((await createDeclarativeAdapter(def).detect())[0]).toMatchObject({ installPath: marker })
  })
})

describe('registry integration', () => {
  it('custom hosts plug into adapters, kinds and path resolution; built-ins cannot be shadowed', () => {
    setCustomAdapters([createDeclarativeAdapter(editor()), { ...createDeclarativeAdapter(editor()), id: 'photoshop' }])
    setCustomKinds(hostDefToKinds(editor()))
    expect(getAdapter('my-editor')).toBeDefined()
    expect(getAdapter('photoshop')?.displayName).not.toBe('My Editor')
    expect(getKind('my-editor-plugins')?.hostId).toBe('my-editor')
    expect(allKinds().length).toBeGreaterThan(20)
    expect(resolveHostToolDir('my-editor', 'plugins')).toBe(join(homedir(), '.my-editor', 'plugins'))
  })
})

describe('locations, save, load, delete', () => {
  it('saves to the workspace, loads it back and removes it', () => {
    const res = saveHostDef(editor(), join(workspace, 'hosts'), settings(), userData)
    expect(res.ok).toBe(true)
    expect(JSON.parse(readFileSync(res.file!, 'utf-8')).id).toBe('my-editor')

    const snap = hostsSnapshot(settings(), userData)
    expect(snap.custom.map((h) => h.def.id)).toEqual(['my-editor'])
    expect(snap.custom[0].origin).toBe('workspace')
    expect(snap.kinds.map((k) => k.key)).toEqual(['my-editor-plugins'])
    expect(snap.builtin.length).toBeGreaterThan(10)
    expect(getAdapter('my-editor')).toBeDefined()

    expect(deleteHostFile(res.file!, settings(), userData).ok).toBe(true)
    expect(existsSync(res.file!)).toBe(false)
    expect(hostsSnapshot(settings(), userData).custom).toEqual([])
    expect(getAdapter('my-editor')).toBeUndefined()
  })

  it('refuses arbitrary save folders, arbitrary delete paths and duplicate ids', () => {
    expect(saveHostDef(editor(), join(root, 'elsewhere'), settings(), userData).ok).toBe(false)
    const outside = join(root, 'notes.json')
    writeFileSync(outside, '{}')
    expect(deleteHostFile(outside, settings(), userData).ok).toBe(false)
    expect(existsSync(outside)).toBe(true)

    expect(saveHostDef(editor(), join(workspace, 'hosts'), settings(), userData).ok).toBe(true)
    const dup = saveHostDef(editor(), join(userData, 'hosts'), settings(), userData)
    expect(dup.ok).toBe(false)
    // saving over the same file is an edit, not a duplicate
    expect(saveHostDef(editor({ displayName: 'Renamed' }), join(workspace, 'hosts'), settings(), userData).ok).toBe(true)
  })

  it('reports broken files as issues without dropping good ones', () => {
    saveHostDef(editor(), join(workspace, 'hosts'), settings(), userData)
    writeFileSync(join(workspace, 'hosts', 'broken.json'), '{ nope')
    writeFileSync(join(workspace, 'hosts', 'bad.json'), JSON.stringify({ id: 'photoshop' }))
    const snap = hostsSnapshot(settings(), userData)
    expect(snap.custom.map((h) => h.def.id)).toEqual(['my-editor'])
    expect(snap.issues.length).toBe(2)
  })

  it('only loads shared-folder hosts from trusted sources', () => {
    mkdirSync(join(shared, 'hosts'))
    writeFileSync(join(shared, 'hosts', 'my-editor.json'), JSON.stringify(editor()))
    const src = (trust: string) => ({ sources: [{ id: 's', type: 'folder', enabled: true, path: shared, trust }] })

    const untrusted = hostsSnapshot(settings(src('untrusted')), userData)
    expect(untrusted.custom).toEqual([])
    expect(untrusted.issues[0].errors[0]).toMatch(/not trusted/)

    const trusted = hostsSnapshot(settings(src('trusted')), userData)
    expect(trusted.custom[0].origin).toBe('shared')
  })

  it('workspace wins over a personal host with the same id', () => {
    saveHostDef(editor({ displayName: 'Workspace one' }), join(workspace, 'hosts'), settings(), userData)
    mkdirSync(join(userData, 'hosts'))
    writeFileSync(join(userData, 'hosts', 'my-editor.json'), JSON.stringify(editor({ displayName: 'Personal one' })))
    const snap = hostsSnapshot(settings(), userData)
    expect(snap.custom.map((h) => h.def.displayName)).toEqual(['Workspace one'])
    expect(snap.issues.length).toBe(1)
  })
})

describe('pathToTemplate', () => {
  it('prefers the app folder, then the most specific user folder', () => {
    const app = join(root, 'App')
    expect(pathToTemplate(join(app, 'Scripts', 'Live'), app)).toBe('{installPath}/Scripts/Live')
    expect(pathToTemplate(join(homedir(), 'Documents', 'Tools'))).toBe('{documents}/Tools')
    expect(pathToTemplate(join(homedir(), '.cursor', 'skills'))).toBe('{home}/.cursor/skills')
    const outside = process.platform === 'win32' ? 'C:\\Elsewhere\\x' : '/opt/elsewhere/x'
    expect(pathToTemplate(outside, app)).toBe(outside)
  })
})

describe('testHostDef', () => {
  it('reports resolved paths and whether they exist', async () => {
    const dir = join(root, 'exists')
    mkdirSync(dir)
    const { result, errors } = await testHostDef(editor({ targets: { a: { path: dir }, b: { path: join(root, 'missing') } } }))
    expect(errors).toEqual([])
    expect(result!.targets.map((t) => t.paths[0].exists)).toEqual([true, false])
  })

  it('returns validation errors for a bad draft', async () => {
    const r = await testHostDef({ id: 'x' })
    expect(r.result).toBeUndefined()
    expect(r.errors.length).toBeGreaterThan(0)
  })
})

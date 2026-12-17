/**
 * Install round trip for every built-in tool kind that installs into a host folder, plus a
 * declarative (custom) host: install -> detect -> update -> uninstall -> delete tool.
 *
 * Everything runs against a temp fake HOME / APPDATA / host install folders and a temp
 * userData (ledger). Adding a kind to TOOL_KINDS (or a target to CUSTOM_HOST) adds a row here
 * automatically; a host whose install folder needs a name or layout the table doesn't know
 * fails loudly in `appPathFor` until you add one line to APP_DIRS.
 *
 * Not covered (not hermetic):
 *   figma-plugin  stages files, copies a path to the clipboard and opens the browser.
 *   os-installer  (and `bundle`) run an arbitrary bat/sh installer script.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, join, sep } from 'path'
import type { BrowserWindow } from 'electron'

let userData = ''
vi.mock('electron', () => ({
  app: { getPath: (n: string) => (n === 'userData' ? userData : join(userData, n)), getVersion: () => '9.9.9' },
  BrowserWindow: class {},
  shell: {},
  clipboard: {},
  dialog: {},
}))
vi.mock('../main/services/settings-store', () => ({ loadSettings: () => ({ sources: [] }) }))
// PlayerDebugMode writes the registry / user defaults: replace with a spy.
vi.mock('../main/hosts/cep', async (orig) => ({
  ...(await orig<typeof import('../main/hosts/cep')>()),
  enableCepDebugMode: vi.fn(async () => {}),
}))

import { enableCepDebugMode } from '../main/hosts/cep'
import { installTool } from '../main/services/tool-installer'
import { uninstallTool } from '../main/services/tool-uninstaller'
import { deleteToolEverywhere, type DeleteTarget } from '../main/services/tool-deleter'
import { checkInstallStatus, checkPerVersionStatus } from '../main/services/install-detector'
import { getLedgerEntries, invalidateLedgerCache, normalizeLedgerPath, removeLedgerEntry, upsertLedgerEntry } from '../main/services/install-ledger'
import { clearSourceHashCache, listFilesUnder } from '../main/services/install-files'
import { hostToolDirs, hostVersionLabel, resolveHostToolDir, setCustomAdapters, toolHostTarget } from '../main/hosts/registry'
import { createDeclarativeAdapter } from '../main/hosts/custom-hosts'
import { inferTool } from '../main/services/tool-inferrer'
import { maxonPrefsDir } from '../main/hosts/c4d-paths'
import { hostDefToKinds, validateHostDef, type HostDef } from '../shared/host-defs'
import { buildManifestForKind, buildStarterFiles, expandTokens, TOOL_KINDS, type KindSpec, type ToolKind } from '../shared/tool-kinds'
import type { AppVersion, DetectedApps, ToolManifest } from '../shared/types'

// ─── Table ───────────────────────────────────────────────────────────────────

/** A declarative host: a versioned file target and a user-level folder target. */
const CUSTOM_HOST: HostDef = {
  id: 'test-daw',
  displayName: 'Test DAW',
  targets: {
    presets: { type: 'file', extension: '.preset', path: '{installPath}/Presets' },
    'user-plugins': { path: '{documents}/TestDAW/Plugins' },
  },
}

const NOT_HERMETIC = new Set(['figma-plugin', 'os-installer'])

const aeScript = TOOL_KINDS.find((k) => k.key === 'ae-script')!

interface Row {
  name: string
  kind: ToolKind
  /** Manifest ships `files[]` (helper dropped in v2) instead of a single fileName. */
  multiFile?: boolean
}

const ROWS: Row[] = [
  ...TOOL_KINDS.filter((k) => !NOT_HERMETIC.has(k.key)).map((kind) => ({ name: kind.key, kind })),
  ...hostDefToKinds(CUSTOM_HOST).map((kind) => ({ name: `custom ${kind.key}`, kind })),
  { name: 'ae-script (files[] manifest)', kind: aeScript, multiFile: true },
]

/** Host install folder (what the app detector would report) per host id, for hosts whose targets need one. */
const APP_DIRS: Record<string, (root: string, home: string) => string> = {
  aftereffects: (r) => join(r, 'pf', 'Adobe', 'Adobe After Effects 2024'),
  cinema4d: (r) => join(r, 'pf', 'Maxon', 'Maxon Cinema 4D 2024'),
  houdini: (_r, h) => join(h, 'Documents', 'houdini21.0'), // the user pref dir
  photoshop: (r) => join(r, 'pf', 'Adobe', 'Adobe Photoshop 2024'),
  illustrator: (r) => join(r, 'pf', 'Adobe', 'Adobe Illustrator 2024'),
  blender: (r) => join(r, 'pf', 'Blender Foundation', 'Blender 4.2'),
  unreal: (r) => join(r, 'pf', 'Epic Games', 'UE_5.4'),
  zbrush: (r) => join(r, 'pf', 'ZBrush 2024'),
  'test-daw': (r) => join(r, 'pf', 'TestDAW 1.0'),
}

function appPathFor(kind: ToolKind, root: string, home: string): string | undefined {
  if (!kind.requiresAppVersion) return undefined
  const make = APP_DIRS[kind.hostId]
  if (!make) throw new Error(`Add "${kind.hostId}" to APP_DIRS in install-roundtrip.test.ts`)
  const p = make(root, home)
  mkdirSync(p, { recursive: true })
  if (kind.hostId === 'cinema4d') mkdirSync(join(maxonPrefsDir(), 'Maxon Cinema 4D 2024_AB12CD'), { recursive: true })
  return p
}

// ─── Fixture ─────────────────────────────────────────────────────────────────

const SPEC: KindSpec = { id: 'rt-tool', name: 'RT Tool', description: 'round trip', author: 'test' }

let root = ''
let home = ''
const savedEnv: Record<string, string | undefined> = {}
const ENV_KEYS = ['HOME', 'USERPROFILE', 'APPDATA']

beforeAll(() => {
  const { def } = validateHostDef(CUSTOM_HOST)
  setCustomAdapters([createDeclarativeAdapter(def!)])
})
afterAll(() => setCustomAdapters([]))

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-roundtrip-'))
  home = join(root, 'home')
  userData = join(root, 'userData')
  mkdirSync(home, { recursive: true })
  mkdirSync(userData, { recursive: true })
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k]
  process.env['HOME'] = home
  process.env['USERPROFILE'] = home
  process.env['APPDATA'] = join(home, 'AppData', 'Roaming')
  invalidateLedgerCache()
  clearSourceHashCache()
  vi.mocked(enableCepDebugMode).mockClear()
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
  invalidateLedgerCache()
  clearSourceHashCache()
  rmSync(root, { recursive: true, force: true })
})

interface Ctx {
  row: Row
  tool: ToolManifest
  toolDir: string
  /** Payload file inside the tool folder that tests edit to simulate a new version. */
  main: string
  appPath?: string
  apps: DetectedApps
  /** Host folder the resolver says the tool is installed into. */
  dir: string
  /** The detection file/folder inside `dir`. */
  detectionPath: string
  /** Paths inside `dir` that v1 ships and v2 must remove. */
  droppedInV2: string[]
}

const win = { webContents: { send: vi.fn() } } as unknown as BrowserWindow

function write(p: string, body: string): void {
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, body)
}

function setup(row: Row, sourceType: 'folder' | 'workspace' = 'folder'): Ctx {
  const { kind } = row
  const toolDir = join(root, 'tools', 'RT Tool')
  mkdirSync(toolDir, { recursive: true })

  const manifest = buildManifestForKind(kind, SPEC)
  const fileName = kind.fileName ? expandTokens(kind.fileName, SPEC) : undefined
  const starters = buildStarterFiles(kind, SPEC)
  for (const f of starters) write(join(toolDir, f.path), f.content)
  if (kind.binary && fileName) write(join(toolDir, fileName), 'binary-v1')
  const main = fileName ?? starters[0].path

  const isFolderKind = !fileName
  const droppedInV2: string[] = []
  if (isFolderKind) {
    write(join(toolDir, 'sub', 'old.txt'), 'only in v1')
    droppedInV2.push(join(manifest.folderName || manifest.id, 'sub', 'old.txt'))
  }
  if (row.multiFile) {
    write(join(toolDir, 'helper.jsx'), '// helper')
    manifest.files = [
      { source: main, destination: main },
      { source: 'helper.jsx', destination: 'helper.jsx' },
    ]
    droppedInV2.push('helper.jsx')
  }
  write(join(toolDir, 'tool.manifest.json'), JSON.stringify(manifest))

  const tool = { ...manifest, _sourceType: sourceType, _toolDir: toolDir } as ToolManifest
  const appPath = appPathFor(kind, root, home)

  const apps: DetectedApps = { afterEffects: [], cinema4d: [], houdini: [], hosts: {} }
  if (appPath) {
    const v: AppVersion = { name: basename(appPath), year: hostVersionLabel(appPath), path: appPath }
    if (kind.hostId === 'aftereffects') apps.afterEffects = [v]
    else if (kind.hostId === 'cinema4d') apps.cinema4d = [v]
    else if (kind.hostId === 'houdini') apps.houdini = [v]
    else apps.hosts![kind.hostId] = [v]
  }

  const ht = toolHostTarget(tool)!
  const dir = resolveHostToolDir(ht.hostId, ht.target, appPath)!
  const rel = tool.installDetection.relativePath!
  return { row, tool, toolDir, main, appPath, apps, dir, detectionPath: join(dir, rel), droppedInV2 }
}

const install = (c: Ctx, tool: ToolManifest = c.tool) => installTool(tool, c.appPath, win, undefined, c.toolDir)

const status = (c: Ctx, tool: ToolManifest = c.tool) => {
  clearSourceHashCache()
  return checkInstallStatus(tool, c.apps)
}

const isCep = (k: ToolKind): boolean => k.toolType === 'cep_extension' || k.manifest.target === 'cep'

/** Files in `dir` that are not ours: a neighbouring tool the uninstall must leave alone. */
function seedNeighbour(c: Ctx): string {
  const p = join(c.dir, 'neighbour-tool.txt')
  write(p, 'not ours')
  return p
}

const inside = (parent: string, p: string): boolean => normalizeLedgerPath(p).startsWith(normalizeLedgerPath(parent) + sep)

/** v2 of the tool: new content, new version, v1-only files and manifest entries removed. */
function makeV2(c: Ctx): ToolManifest {
  writeFileSync(join(c.toolDir, c.main), readFileSync(join(c.toolDir, c.main), 'utf8') + '\n// v2')
  rmSync(join(c.toolDir, 'sub'), { recursive: true, force: true })
  const files = c.row.multiFile ? [{ source: c.main, destination: c.main }] : c.tool.files
  return { ...c.tool, version: '1.1.0', files }
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe.each(ROWS)('install round trip: $name', (row) => {
  it('installs where the resolver says, records the files and detects it', async () => {
    const c = setup(row)
    expect(inside(root, c.dir), `${c.dir} is outside the fake machine`).toBe(true)
    expect(status(c)).toBe('not_installed')

    const r = await install(c)
    expect(r.success, r.error).toBe(true)

    expect(existsSync(c.detectionPath), c.detectionPath).toBe(true)
    const entries = getLedgerEntries(c.tool.id)
    expect(entries).toHaveLength(1)
    const [e] = entries
    expect(normalizeLedgerPath(e.installPath)).toBe(normalizeLedgerPath(c.dir))
    expect(e.version).toBe('1.0.0')
    expect(e.contentHash).toBeTruthy()
    expect(e.files!.length).toBeGreaterThan(0)
    for (const f of e.files!) {
      expect(inside(c.dir, f), f).toBe(true)
      expect(existsSync(f), f).toBe(true)
    }
    expect(e.files!.some((f) => normalizeLedgerPath(f) === normalizeLedgerPath(c.detectionPath) || inside(c.detectionPath, f))).toBe(true)
    // The resolver's other folders (detect/uninstall fallbacks) include the install folder.
    const ht = toolHostTarget(c.tool)!
    expect(hostToolDirs(ht.hostId, ht.target, c.appPath)[0]).toBe(c.dir)

    expect(status(c)).toBe('installed')
    if (c.tool.requiresAppVersion) expect(checkPerVersionStatus(c.tool, c.apps)).toEqual({ [c.appPath!]: 'installed' })

    // PlayerDebugMode is a side effect of CEP installs only.
    expect(vi.mocked(enableCepDebugMode).mock.calls.length).toBe(isCep(row.kind) ? 1 : 0)
  })

  it('reports not_installed when the installed file is removed by hand', async () => {
    const c = setup(row)
    expect((await install(c)).success).toBe(true)
    rmSync(c.detectionPath, { recursive: true, force: true })
    expect(status(c)).toBe('not_installed')
  })

  it('flags an update when the source content or the version changes', async () => {
    const c = setup(row)
    expect((await install(c)).success).toBe(true)

    // Version bump alone.
    expect(status(c, { ...c.tool, version: '1.0.1' })).toBe('update_available')

    // Content edit without a version bump (copied install: the recorded hash differs).
    writeFileSync(join(c.toolDir, c.main), readFileSync(join(c.toolDir, c.main), 'utf8') + '\n// edited')
    expect(status(c)).toBe('update_available')
  })

  it('reinstalling an update replaces the content and removes files no longer shipped', async () => {
    const c = setup(row)
    expect((await install(c)).success).toBe(true)
    const before = getLedgerEntries(c.tool.id)[0]
    for (const rel of c.droppedInV2) expect(existsSync(join(c.dir, rel)), rel).toBe(true)

    const v2 = makeV2(c)
    expect(status(c, v2)).toBe('update_available')
    const r = await install(c, v2)
    expect(r.success, r.error).toBe(true)

    expect(status(c, v2)).toBe('installed')
    const entries = getLedgerEntries(c.tool.id)
    expect(entries).toHaveLength(1)
    expect(entries[0].version).toBe('1.1.0')
    expect(entries[0].contentHash).not.toBe(before.contentHash)
    expect(entries[0].installedAt).toBe(before.installedAt)
    expect(entries[0].updatedAt).toBeTruthy()

    for (const rel of c.droppedInV2) expect(existsSync(join(c.dir, rel)), `${rel} should be gone`).toBe(false)
    if (!row.multiFile && !row.kind.fileName) {
      expect(existsSync(join(c.dir, c.tool.folderName || c.tool.id, 'sub')), 'emptied folder').toBe(false)
    }
    // The main payload is the new version.
    const installedMain = row.kind.fileName
      ? join(c.dir, basename(c.main))
      : join(c.dir, c.tool.folderName || c.tool.id, c.main)
    if (existsSync(installedMain)) expect(readFileSync(installedMain, 'utf8')).toContain('v2')
    for (const f of entries[0].files!) expect(existsSync(f), f).toBe(true)
  })

  it('uninstall removes exactly the recorded files and the ledger entry', async () => {
    const c = setup(row)
    const neighbour = seedNeighbour(c)
    const before = listFilesUnder(c.dir).sort()
    expect((await install(c)).success).toBe(true)
    const recorded = getLedgerEntries(c.tool.id)[0].files!
    expect(listFilesUnder(c.dir).length).toBeGreaterThan(before.length)

    const r = await uninstallTool(c.tool, c.appPath)
    expect(r.success, r.error).toBe(true)

    for (const f of recorded) expect(existsSync(f), f).toBe(false)
    expect(existsSync(c.detectionPath)).toBe(false)
    expect(existsSync(neighbour)).toBe(true)
    expect(listFilesUnder(c.dir).sort()).toEqual(before)
    expect(getLedgerEntries(c.tool.id)).toEqual([])
    expect(status(c)).toBe('not_installed')
    expect(existsSync(join(c.toolDir, c.main)), 'workspace source untouched').toBe(true)
  })

  it('delete tool: uninstalls the live-linked install, trashes the folder, clears the ledger', async () => {
    const c = setup(row, 'workspace')
    seedNeighbour(c)
    const before = listFilesUnder(c.dir).sort()
    const r = await install(c)
    expect(r.success, r.error).toBe(true)
    expect(status(c)).toBe('installed')

    // Same target selection as the Delete tool flow.
    const targets: DeleteTarget[] = c.tool.requiresAppVersion
      ? Object.keys(checkPerVersionStatus(c.tool, c.apps)).map((appPath) => ({ appPath, label: hostVersionLabel(appPath) }))
      : [{ label: c.tool.name }]
    const trashDir = join(root, 'trash')
    let sourceIntactWhenTrashed = false
    const out = await deleteToolEverywhere(c.tool, c.toolDir, targets, {
      uninstall: uninstallTool,
      trash: async (p) => {
        sourceIntactWhenTrashed = existsSync(join(p, c.main)) && existsSync(join(p, 'tool.manifest.json'))
        mkdirSync(trashDir, { recursive: true })
        renameSync(p, join(trashDir, basename(p)))
      },
      cleanup: (id) => removeLedgerEntry(id),
    })

    expect(out.error).toBeUndefined()
    expect(out).toMatchObject({ ok: true, folderTrashed: true, failures: [] })
    expect(out.uninstalled).toHaveLength(1)
    expect(sourceIntactWhenTrashed, 'uninstall must not delete through the live link').toBe(true)
    expect(existsSync(c.toolDir)).toBe(false)
    expect(readdirSync(trashDir)).toEqual([basename(c.toolDir)])
    expect(existsSync(join(trashDir, basename(c.toolDir), c.main))).toBe(true)
    expect(existsSync(c.detectionPath)).toBe(false)
    expect(listFilesUnder(c.dir).sort()).toEqual(before)
    expect(getLedgerEntries(c.tool.id)).toEqual([])
  })
})

describe('install round trip: extras', () => {
  it('ae-panel installs into ScriptUI Panels, ae-script into Scripts', async () => {
    const panel = setup({ name: 'ae-panel', kind: TOOL_KINDS.find((k) => k.key === 'ae-panel')! })
    expect(basename(panel.dir)).toBe('ScriptUI Panels')
    expect((await install(panel)).success).toBe(true)
    expect(existsSync(join(panel.dir, 'rt-tool.jsx'))).toBe(true)
    expect(existsSync(join(dirname(panel.dir), 'rt-tool.jsx'))).toBe(false)
  })

  it('installs, detects and uninstalls a multi-script package (files[] with a sub-folder) from the importer', async () => {
    const c = setup({ name: 'ae-script', kind: aeScript })
    write(join(c.toolDir, 'a.jsx'), 'app.beginUndoGroup("a")')
    write(join(c.toolDir, 'lib', 'b.jsx'), 'app.beginUndoGroup("b")')
    const inferred = inferTool({
      name: 'RT Tool',
      files: ['a.jsx', 'lib/b.jsx'],
      read: () => 'app.beginUndoGroup("x")',
      author: 'test',
      packageAll: true,
    })
    const tool = { ...inferred.manifest, _sourceType: 'folder', _toolDir: c.toolDir } as ToolManifest
    expect(tool.files?.map((f) => f.destination)).toEqual(['a.jsx', 'lib/b.jsx'])
    expect(tool.fileName).toBeUndefined()
    const neighbour = seedNeighbour(c)

    const r = await install(c, tool)
    expect(r.success, r.error).toBe(true)
    expect(existsSync(join(c.dir, 'a.jsx'))).toBe(true)
    expect(existsSync(join(c.dir, 'lib', 'b.jsx'))).toBe(true)
    expect(status(c, tool)).toBe('installed')

    expect((await uninstallTool(tool, c.appPath)).success).toBe(true)
    expect(existsSync(join(c.dir, 'a.jsx'))).toBe(false)
    expect(existsSync(join(c.dir, 'lib', 'b.jsx'))).toBe(false)
    expect(existsSync(neighbour)).toBe(true)
    expect(status(c, tool)).toBe('not_installed')
  })

  it('a tool installed into two host versions gets one entry each and uninstalls per version', async () => {
    const c = setup({ name: 'blender-addon', kind: TOOL_KINDS.find((k) => k.key === 'blender-addon')! })
    const other = join(root, 'pf', 'Blender Foundation', 'Blender 4.3')
    mkdirSync(other, { recursive: true })
    expect((await install(c)).success).toBe(true)
    expect((await installTool(c.tool, other, win, undefined, c.toolDir)).success).toBe(true)
    expect(getLedgerEntries(c.tool.id)).toHaveLength(2)

    expect((await uninstallTool(c.tool, c.appPath)).success).toBe(true)
    const left = getLedgerEntries(c.tool.id)
    expect(left).toHaveLength(1)
    expect(normalizeLedgerPath(left[0].installPath)).toBe(normalizeLedgerPath(resolveHostToolDir('blender', 'addons', other)!))
    expect(existsSync(join(resolveHostToolDir('blender', 'addons', other)!, 'rt_tool.py'))).toBe(true)
  })

  it('runs PlayerDebugMode once per CEP install and never on uninstall', async () => {
    const c = setup({ name: 'premiere-cep', kind: TOOL_KINDS.find((k) => k.key === 'premiere-cep')! })
    expect((await install(c)).success).toBe(true)
    expect((await install(c)).success).toBe(true)
    expect(vi.mocked(enableCepDebugMode)).toHaveBeenCalledTimes(2)
    await uninstallTool(c.tool, c.appPath)
    expect(vi.mocked(enableCepDebugMode)).toHaveBeenCalledTimes(2)
  })
})

describe('install safety: artist files survive', () => {
  const cep = () => ({ name: 'premiere-cep', kind: TOOL_KINDS.find((k) => k.key === 'premiere-cep')! })

  it('a copied folder install keeps a file the artist added, through two updates and an uninstall', async () => {
    const c = setup(cep())
    const folder = join(c.dir, c.tool.folderName || c.tool.id)
    expect((await install(c)).success).toBe(true)

    const preset = join(folder, 'presets', 'mine.ffx')
    write(preset, 'artist preset')
    for (const v of ['1.0.1', '1.0.2']) {
      writeFileSync(join(c.toolDir, c.main), readFileSync(join(c.toolDir, c.main), 'utf8') + `\n// ${v}`)
      const r = await install(c, { ...c.tool, version: v })
      expect(r.success, r.error).toBe(true)
      expect(existsSync(preset), `after update ${v}`).toBe(true)
      expect(getLedgerEntries(c.tool.id)[0].files).not.toContain(preset)
    }

    expect((await uninstallTool(c.tool, c.appPath)).success).toBe(true)
    expect(readFileSync(preset, 'utf8')).toBe('artist preset')
    expect(existsSync(join(folder, c.main))).toBe(false)
  })

  it('an older ledger entry that claimed an artist file does not delete it on update or uninstall', async () => {
    const c = setup(cep())
    const folder = join(c.dir, c.tool.folderName || c.tool.id)
    expect((await install(c)).success).toBe(true)
    const preset = join(folder, 'presets', 'mine.ffx')
    write(preset, 'artist preset')
    // What a previous version of the hub wrote: everything on disk, with no `exact` flag.
    const e = getLedgerEntries(c.tool.id)[0]
    upsertLedgerEntry({ ...e, files: [...e.files!, preset], exact: undefined })

    expect((await install(c, { ...c.tool, version: '1.0.1' })).success).toBe(true)
    expect(existsSync(preset)).toBe(true)
    expect(getLedgerEntries(c.tool.id)[0].exact).toBe(true)

    upsertLedgerEntry({ ...getLedgerEntries(c.tool.id)[0], files: [...getLedgerEntries(c.tool.id)[0].files!, preset], exact: undefined })
    expect((await uninstallTool({ ...c.tool, _sourceType: 'folder', _toolDir: c.toolDir } as ToolManifest, c.appPath)).success).toBe(true)
    expect(existsSync(preset)).toBe(true)
  })

  it('a live-link install moves an unmanaged host copy aside instead of deleting it', async () => {
    const c = setup({ name: 'ae-script', kind: aeScript }, 'workspace')
    mkdirSync(c.dir, { recursive: true })
    write(c.detectionPath, '// the artist\'s own version')

    const r = await install(c)
    expect(r.success, r.error).toBe(true)
    expect(r.note).toMatch(/moved to/)
    const kept = join(userData, 'replaced-copies')
    const saved = readdirSync(kept)
    expect(saved).toHaveLength(1)
    expect(readFileSync(join(kept, saved[0]), 'utf8')).toBe('// the artist\'s own version')
    expect(existsSync(c.detectionPath)).toBe(true)
  })

  it('a live-link install moves a folder with the artist\'s extra files aside, but not a clean hub copy', async () => {
    const c = setup(cep(), 'workspace')
    const folder = join(c.dir, c.tool.folderName || c.tool.id)
    write(join(folder, 'artist-notes.txt'), 'mine')

    const r = await install(c)
    expect(r.success, r.error).toBe(true)
    const kept = join(userData, 'replaced-copies')
    const saved = readdirSync(kept)
    expect(saved).toHaveLength(1)
    expect(readFileSync(join(kept, saved[0], 'artist-notes.txt'), 'utf8')).toBe('mine')

    // Reinstalling over the hub's own link needs nothing moved.
    expect((await install(c)).success).toBe(true)
    expect(readdirSync(kept)).toHaveLength(1)
  })
})
/**
 * Photoshop scripts must land where File > Scripts reads them (<install folder>\Presets\Scripts):
 * path resolution per version, the protected-folder copy, failed/declined writes, post-install
 * verification, and cleanup of copies an earlier hub version left in the per-user folder.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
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

// A denied unelevated write: the next cpSync fails with EPERM, like Program Files without admin rights.
vi.mock('fs', async (orig) => {
  const real = await orig<typeof import('fs')>()
  return { ...real, cpSync: vi.fn(real.cpSync) }
})
// UAC: approved by default (the real elevated copy is replaced by a plain copy), declined on demand.
vi.mock('../main/services/win-elevate', async (orig) => {
  const real = await orig<typeof import('../main/services/win-elevate')>()
  return { ...real, runElevatedPowerShell: vi.fn(async () => {}) }
})
vi.mock('../main/services/install-strategies/host-files', async (orig) => {
  const real = await orig<typeof import('../main/services/install-strategies/host-files')>()
  return { ...real, installHostFiles: vi.fn(real.installHostFiles) }
})
vi.mock('../main/services/install-guard', async (orig) => {
  const real = await orig<typeof import('../main/services/install-guard')>()
  return { ...real, needsElevationToWrite: vi.fn(real.needsElevationToWrite) }
})

import { cpSync } from 'fs'
import { runElevatedPowerShell } from '../main/services/win-elevate'
import { installHostFiles } from '../main/services/install-strategies/host-files'
import { expectedInstalledPaths, needsElevationToWrite, verifyInstalledAt } from '../main/services/install-guard'
import { installTool } from '../main/services/tool-installer'
import { uninstallTool } from '../main/services/tool-uninstaller'
import { checkInstallStatus } from '../main/services/install-detector'
import { getToolInstallStatus } from '../main/services/install-status'
import { getLedgerEntries, invalidateLedgerCache, upsertLedgerEntry } from '../main/services/install-ledger'
import { clearSourceHashCache } from '../main/services/install-files'
import { loaderStub } from '../main/services/dev-link'
import { hostStrayDirs, hostToolDirs, resolveHostToolDir } from '../main/hosts/registry'
import { buildManifestForKind, TOOL_KINDS } from '../shared/tool-kinds'
import type { DetectedApps, ToolManifest } from '../shared/types'

const kind = TOOL_KINDS.find((k) => k.key === 'photoshop-script')!
const win = { webContents: { send: vi.fn() } } as unknown as BrowserWindow

let root = ''
let home = ''
const savedEnv: Record<string, string | undefined> = {}
const ENV_KEYS = ['HOME', 'USERPROFILE', 'APPDATA']

const psApp = (v: string): string => join(root, 'Program Files', 'Adobe', `Adobe Photoshop ${v}`)

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-ps-'))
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
  vi.mocked(runElevatedPowerShell).mockClear()
  vi.mocked(needsElevationToWrite).mockClear()
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
  vi.mocked(cpSync).mockReset()
  vi.mocked(installHostFiles).mockClear()
  vi.mocked(needsElevationToWrite).mockReset()
  invalidateLedgerCache()
  clearSourceHashCache()
  rmSync(root, { recursive: true, force: true })
})

/** A workspace tool shaped like puzzle-matte-export, plus a detected Photoshop `version`. */
function setup(version = '2027') {
  const toolDir = join(root, 'Tools-Hub', 'Puzzle Matte Export')
  mkdirSync(toolDir, { recursive: true })
  const manifest = buildManifestForKind(kind, { id: 'puzzle-matte-export', name: 'Puzzle Matte Export', description: 'x', author: 'test' })
  const source = join(toolDir, 'puzzle-matte-export.jsx')
  writeFileSync(source, '// v1')
  writeFileSync(join(toolDir, 'tool.manifest.json'), JSON.stringify(manifest))
  const tool = { ...manifest, _sourceType: 'workspace', _toolDir: toolDir } as ToolManifest
  const appPath = psApp(version)
  mkdirSync(appPath, { recursive: true })
  const apps: DetectedApps = {
    afterEffects: [],
    cinema4d: [],
    houdini: [],
    hosts: { photoshop: [{ name: `Photoshop ${version}`, year: version, path: appPath }] },
  }
  const loadDir = join(appPath, 'Presets', 'Scripts')
  return { tool, toolDir, source, appPath, apps, loadDir, loaded: join(loadDir, 'puzzle-matte-export.jsx') }
}

const install = (c: ReturnType<typeof setup>, tool: ToolManifest = c.tool) => installTool(tool, c.appPath, win, undefined, c.toolDir)
const status = (c: ReturnType<typeof setup>) => {
  clearSourceHashCache()
  return checkInstallStatus(c.tool, c.apps)
}

describe('photoshop scripts: where they install', () => {
  it.each(['2026', '2027'])('Photoshop %s uses that version\'s own Presets/Scripts folder', (v) => {
    const c = setup(v)
    expect(resolveHostToolDir('photoshop', 'scripts', c.appPath)).toBe(c.loadDir)
    expect(hostToolDirs('photoshop', 'scripts', c.appPath)).toEqual([c.loadDir])
    expect(c.loadDir).toContain(`Adobe Photoshop ${v}`)
  })

  it('installs into the app folder and nowhere under AppData', async () => {
    const c = setup()
    const r = await install(c)
    expect(r.success, r.error).toBe(true)
    expect(existsSync(c.loaded)).toBe(true)
    expect(getLedgerEntries(c.tool.id).map((e) => e.installPath)).toEqual([c.loadDir])
    expect(existsSync(join(home, 'AppData', 'Roaming', 'Adobe'))).toBe(false)
    expect(status(c)).toBe('installed')
  })

  it('2026 and 2027 installs are independent', async () => {
    const a = setup('2026')
    const b = setup('2027')
    expect((await install(a)).success).toBe(true)
    expect(existsSync(a.loaded)).toBe(true)
    expect(existsSync(b.loaded)).toBe(false)
    expect(status(b)).toBe('not_installed')
  })
})

describe('photoshop scripts: protected folder (needs admin)', () => {
  it('copies instead of linking, records linked: false and flags updates when the source changes', async () => {
    const c = setup()
    vi.mocked(needsElevationToWrite).mockReturnValue(true)
    const r = await install(c)
    expect(r.success, r.error).toBe(true)
    expect(r.linked).toBe(false)
    expect(r.note).toMatch(/administrator/i)
    expect(r.note).toMatch(/reinstall/i)

    expect(lstatSync(c.loaded).isFile()).toBe(true)
    expect(readFileSync(c.loaded, 'utf8')).toBe('// v1')
    const [e] = getLedgerEntries(c.tool.id)
    expect(e.linked).toBeUndefined()
    expect(e.contentHash).toBeTruthy()
    expect(status(c)).toBe('installed')

    writeFileSync(c.source, '// v2')
    expect(status(c)).toBe('update_available')
    expect(readFileSync(c.loaded, 'utf8')).toBe('// v1') // the installed copy does not change by itself

    expect((await install(c)).success).toBe(true)
    expect(readFileSync(c.loaded, 'utf8')).toBe('// v2')
    expect(status(c)).toBe('installed')
  })
})

describe('photoshop scripts: failed or declined writes', () => {
  const denied = (): never => {
    throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
  }

  it('declining UAC reports an error and leaves the tool not installed', async () => {
    const c = setup()
    vi.mocked(cpSync).mockImplementationOnce(denied)
    vi.mocked(runElevatedPowerShell).mockRejectedValueOnce(new Error('Administrator permission was declined.'))

    const r = await install(c)
    expect(r.success).toBe(false)
    // Windows: the UAC prompt; elsewhere the plain permission error.
    expect(r.error).toMatch(process.platform === 'win32' ? /declined/i : /permission/i)
    expect(existsSync(c.loaded)).toBe(false)
    expect(getLedgerEntries(c.tool.id)).toEqual([])
    expect(status(c)).toBe('not_installed')
    expect(getToolInstallStatus(c.tool, c.apps)).toMatchObject({ installed: false, state: 'not_installed' })
  })

  it('a copy that reports success but leaves nothing in the host folder is not an install', async () => {
    const c = setup()
    vi.mocked(installHostFiles).mockImplementationOnce(async () => {})

    const r = await install(c)
    expect(r.success).toBe(false)
    expect(r.error).toContain(c.loadDir)
    expect(r.error).toMatch(/not marked as installed/)
    expect(getLedgerEntries(c.tool.id)).toEqual([])
    expect(status(c)).toBe('not_installed')
  })

  it('a failed reinstall keeps the previously installed version recorded', async () => {
    const c = setup()
    expect((await install(c)).success).toBe(true)
    vi.mocked(installHostFiles).mockImplementationOnce(async () => {
      throw new Error('disk full')
    })
    const r = await install(c, { ...c.tool, version: '1.0.1' })
    expect(r).toMatchObject({ success: false, error: 'disk full' })
    expect(getLedgerEntries(c.tool.id)[0].version).toBe(c.tool.version)
  })
})

describe('photoshop scripts: copies an earlier hub version left in the per-user folder', () => {
  /** What the bad install left behind: a stub in AppData\...\Presets\Scripts and a ledger entry saying "installed, linked". */
  function seedStray(c: ReturnType<typeof setup>) {
    const [dir] = hostStrayDirs('photoshop', 'scripts', c.appPath)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'puzzle-matte-export.jsx')
    writeFileSync(file, loaderStub(c.source)!)
    upsertLedgerEntry({
      toolId: c.tool.id,
      version: c.tool.version,
      hostId: 'photoshop',
      hostVersion: '2027',
      installPath: dir,
      files: [file],
      exact: true,
      linked: true,
    })
    return { dir, file }
  }

  it('the stray folder is user-level, under the same Photoshop version, and never a load folder', () => {
    const c = setup()
    const [dir] = hostStrayDirs('photoshop', 'scripts', c.appPath)
    expect(dir).toMatch(/Adobe Photoshop 2027[\\/]Presets[\\/]Scripts$/)
    expect(dir.startsWith(c.appPath)).toBe(false)
    expect(hostToolDirs('photoshop', 'scripts', c.appPath)).not.toContain(dir)
    expect(hostStrayDirs('photoshop', 'actions', c.appPath)).toEqual([])
  })

  it('does not count as installed, and is reported', () => {
    const c = setup()
    const { file } = seedStray(c)
    expect(status(c)).toBe('not_installed')
    const s = getToolInstallStatus(c.tool, c.apps)
    expect(s.installed).toBe(false)
    expect(s.strayPaths).toEqual([file])
  })

  it('reinstalling puts the file in the right folder and removes the stray link, not the workspace file', async () => {
    const c = setup()
    const { dir, file } = seedStray(c)

    const r = await install(c)
    expect(r.success, r.error).toBe(true)
    expect(r.note).toMatch(/Removed the old copy/)
    expect(existsSync(c.loaded)).toBe(true)
    expect(existsSync(file)).toBe(false)
    expect(existsSync(dir)).toBe(true) // the folder itself is not ours
    expect(readFileSync(c.source, 'utf8')).toBe('// v1')
    expect(getLedgerEntries(c.tool.id).map((e) => e.installPath)).toEqual([c.loadDir])
    expect(status(c)).toBe('installed')
    expect(getToolInstallStatus(c.tool, c.apps).strayPaths).toBeUndefined()
  })

  it('leaves a same-named file the hub did not write', async () => {
    const c = setup()
    const [dir] = hostStrayDirs('photoshop', 'scripts', c.appPath)
    mkdirSync(dir, { recursive: true })
    const mine = join(dir, 'puzzle-matte-export.jsx')
    writeFileSync(mine, '// the artist wrote this')

    expect((await install(c)).success).toBe(true)
    expect(readFileSync(mine, 'utf8')).toBe('// the artist wrote this')
  })

  it('uninstall removes the stray copy even when nothing is installed at the load path', async () => {
    const c = setup()
    const { file } = seedStray(c)
    const r = await uninstallTool(c.tool, c.appPath)
    expect(r.success, r.error).toBe(true)
    expect(existsSync(file)).toBe(false)
    expect(existsSync(c.source)).toBe(true)
    expect(getLedgerEntries(c.tool.id)).toEqual([])
  })

  it('uninstall removes both the real install and a stray', async () => {
    const c = setup()
    expect((await install(c)).success).toBe(true)
    const { file } = seedStray(c)
    expect((await uninstallTool(c.tool, c.appPath)).success).toBe(true)
    expect(existsSync(c.loaded)).toBe(false)
    expect(existsSync(file)).toBe(false)
    expect(existsSync(c.source)).toBe(true)
    expect(getLedgerEntries(c.tool.id)).toEqual([])
  })
})

describe('install guard', () => {
  it('verifyInstalledAt passes when the files are there and names the folder when they are not', () => {
    const c = setup()
    mkdirSync(c.loadDir, { recursive: true })
    expect(() => verifyInstalledAt(c.tool, c.loadDir, [c.loaded])).toThrow(/not marked as installed/)
    writeFileSync(c.loaded, '')
    expect(() => verifyInstalledAt(c.tool, c.loadDir, [c.loaded])).not.toThrow()
  })

  it('falls back to the detection file when the install planned no destinations', () => {
    const c = setup()
    expect(expectedInstalledPaths(c.tool, c.loadDir, [])).toEqual([join(c.loadDir, 'puzzle-matte-export.jsx')])
  })

  it('needsElevationToWrite is false for a writable folder, a missing one under it, and off Windows', () => {
    expect(needsElevationToWrite(root, 'win32')).toBe(false)
    expect(needsElevationToWrite(join(root, 'not', 'yet'), 'win32')).toBe(false)
    expect(needsElevationToWrite('/does/not/matter', 'darwin')).toBe(false)
  })

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)('needsElevationToWrite is true when the folder denies writes', () => {
    const locked = join(root, 'locked')
    mkdirSync(locked)
    chmodSync(locked, 0o555)
    try {
      expect(needsElevationToWrite(join(locked, 'sub'), 'win32')).toBe(true)
    } finally {
      chmodSync(locked, 0o755)
    }
    expect(dirname(locked)).toBe(root)
  })
})

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

let userData = ''
vi.mock('electron', () => ({ app: { getPath: () => userData, getVersion: () => '1.0.0' } }))
vi.mock('../main/services/settings-store', () => ({ loadSettings: () => ({ sources: [] }) }))

import {
  getLedgerEntries,
  getLedgerEntry,
  getRecordedFiles,
  invalidateLedgerCache,
  migrateLedger,
  removeLedgerEntry,
  upsertLedgerEntry,
} from '../main/services/install-ledger'
import { clearSourceHashCache, collectInstalledFiles, emptiedDirs, plannedDests, staleFiles, underLink } from '../main/services/install-files'
import { checkInstallStatus } from '../main/services/install-detector'
import { uninstallTool } from '../main/services/tool-uninstaller'
import { loaderStub } from '../main/services/dev-link'
import { hashToolDir } from '../main/services/tool-files'
import type { DetectedApps, ToolManifest } from '../shared/types'

let root: string
let appData: string
let savedAppData: string | undefined

function write(p: string, body = 'x'): string {
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, body)
  return p
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-ledger-'))
  userData = join(root, 'userData')
  appData = join(root, 'appdata')
  mkdirSync(userData, { recursive: true })
  mkdirSync(appData, { recursive: true })
  savedAppData = process.env['APPDATA']
  process.env['APPDATA'] = appData // user-level host folders (Cavalry Scripts) resolve under here on Windows
  invalidateLedgerCache()
  clearSourceHashCache()
})

afterEach(() => {
  if (savedAppData === undefined) delete process.env['APPDATA']
  else process.env['APPDATA'] = savedAppData
  invalidateLedgerCache()
  rmSync(root, { recursive: true, force: true })
})

const entry = (over: Record<string, unknown> = {}) => ({
  toolId: 't',
  version: '1.0.0',
  hostId: 'aftereffects',
  hostVersion: '2024',
  installPath: join(root, 'AE 2024', 'Scripts'),
  ...over,
})

describe('ledger keys', () => {
  it('keys by (toolId, hostId, installPath): hostVersion is not part of the key', () => {
    upsertLedgerEntry(entry())
    upsertLedgerEntry(entry({ installPath: join(root, 'AE 2025', 'Scripts'), hostVersion: '2025' }))
    expect(getLedgerEntries('t')).toHaveLength(2)

    // same folder, different label: replaces rather than adds
    upsertLedgerEntry(entry({ hostVersion: 'whatever', version: '1.1.0' }))
    expect(getLedgerEntries('t')).toHaveLength(2)
    expect(getLedgerEntry('t', 'aftereffects', join(root, 'AE 2024', 'Scripts'))?.version).toBe('1.1.0')

    // different host with the same folder is a different entry
    upsertLedgerEntry(entry({ hostId: 'premiere' }))
    expect(getLedgerEntries('t')).toHaveLength(3)
  })

  it('a folder shared by every host version (CEP) is one entry', () => {
    const cep = join(root, 'CEP', 'extensions')
    upsertLedgerEntry(entry({ installPath: cep, hostVersion: '' }))
    upsertLedgerEntry(entry({ installPath: cep, hostVersion: '2024' }))
    expect(getLedgerEntries('t')).toHaveLength(1)
  })

  it('upsert returns the entry it replaced; remove filters by host and folder', () => {
    expect(upsertLedgerEntry(entry({ files: ['a'] }))).toBeUndefined()
    const prev = upsertLedgerEntry(entry({ files: ['b'] }))
    expect(prev?.files).toEqual(['a'])

    upsertLedgerEntry(entry({ installPath: join(root, 'other') }))
    removeLedgerEntry('t', { installPath: join(root, 'other') })
    expect(getLedgerEntries('t')).toHaveLength(1)
    removeLedgerEntry('t', { hostId: 'nope' })
    expect(getLedgerEntries('t')).toHaveLength(1)
    removeLedgerEntry('t')
    expect(getLedgerEntries('t')).toHaveLength(0)
  })

  it('getRecordedFiles lists everything recorded for a tool', () => {
    upsertLedgerEntry(entry({ files: ['/a', '/b'] }))
    upsertLedgerEntry(entry({ installPath: join(root, 'x'), files: ['/b', '/c'] }))
    expect(getRecordedFiles('t').sort()).toEqual(['/a', '/b', '/c'])
  })
})

describe('ledger migration (schemaVersion 1 -> 2)', () => {
  const v1 = () => ({
    schemaVersion: 1,
    entries: [
      { toolId: 'a', version: '1.0.0', hostId: 'aftereffects', hostVersion: '2024', installPath: join(root, 'AE', 'Scripts'), files: ['a.jsx', 'sub/b.jsx'], installedAt: '2026-01-01T00:00:00.000Z' },
      { toolId: 'a', version: '1.2.0', hostId: 'aftereffects', hostVersion: '', installPath: join(root, 'AE', 'Scripts'), installedAt: '2026-02-01T00:00:00.000Z' },
      { toolId: 'b', version: '1.0.0', hostId: 'os', hostVersion: '', installedAt: '2026-01-01T00:00:00.000Z' },
      { nonsense: true },
    ],
  })

  it('migrates in memory: absolute files, duplicates collapsed to the newest, junk dropped', () => {
    const { ledger, changed } = migrateLedger(v1())
    expect(changed).toBe(true)
    expect(ledger.schemaVersion).toBe(2)
    expect(ledger.entries).toHaveLength(2)
    const a = ledger.entries.find((e) => e.toolId === 'a')!
    expect(a.version).toBe('1.2.0')
  })

  it('makes relative recorded files absolute', () => {
    const one = v1()
    one.entries.splice(1, 1)
    const { ledger } = migrateLedger(one)
    expect(ledger.entries[0].files).toEqual([join(root, 'AE', 'Scripts', 'a.jsx'), join(root, 'AE', 'Scripts', 'sub', 'b.jsx')])
  })

  it('rewrites installs.json in place on first load', () => {
    writeFileSync(join(userData, 'installs.json'), JSON.stringify(v1()))
    expect(getLedgerEntries('a')).toHaveLength(1)
    const onDisk = JSON.parse(readFileSync(join(userData, 'installs.json'), 'utf8'))
    expect(onDisk.schemaVersion).toBe(2)
    expect(onDisk.entries).toHaveLength(2)
  })

  it('leaves a current ledger alone', () => {
    const { changed } = migrateLedger({ schemaVersion: 2, entries: [] })
    expect(changed).toBe(false)
  })
})

describe('recorded files, updates and stale files', () => {
  it('plannedDests mirrors the install layout', () => {
    const dir = join(root, 'dir')
    const t = (extra: Partial<ToolManifest>) => ({ id: 'my-tool', toolType: 'host_tool', installDetection: {}, ...extra }) as unknown as ToolManifest
    expect(plannedDests(t({}), dir)).toEqual([join(dir, 'my-tool')])
    expect(plannedDests(t({ folderName: 'F' }), dir)).toEqual([join(dir, 'F')])
    expect(plannedDests(t({ fileName: 'sub/x.jsx' }), dir)).toEqual([join(dir, 'x.jsx')])
    expect(plannedDests(t({ files: [{ source: 'a', destination: 'b/c.txt' }] }), dir)).toEqual([join(dir, 'b', 'c.txt')])
    expect(plannedDests(t({ toolType: 'houdini_package' as never, installDetection: { relativePath: 'my.json' } as never }), dir)).toEqual([
      join(dir, 'my-tool'),
      join(dir, 'my.json'),
    ])
    expect(plannedDests(t({ toolType: 'jsx_script' as never, fileName: 'x.jsx' }), dir)).toEqual([join(dir, 'x.jsx')])
  })

  it('collectInstalledFiles lists every file below a folder dest, absolute', () => {
    const dir = join(root, 'ext')
    write(join(dir, 'a.txt'))
    write(join(dir, 'sub', 'b.txt'))
    expect(collectInstalledFiles([dir])).toEqual([join(dir, 'a.txt'), join(dir, 'sub', 'b.txt')].sort())
    expect(collectInstalledFiles([join(root, 'missing')])).toEqual([])
  })

  it('an update deletes files the new version no longer ships, and only those', () => {
    const base = join(root, 'host')
    const old = [join(base, 'ext', 'a.js'), join(base, 'ext', 'gone.js'), join(base, 'ext', 'dir', 'old.js')]
    const next = [join(base, 'ext', 'a.js'), join(base, 'ext', 'new.js')]
    const stale = staleFiles({ installPath: base, files: old }, next)
    expect(stale).toEqual([join(base, 'ext', 'gone.js'), join(base, 'ext', 'dir', 'old.js')])
    expect(emptiedDirs(base, stale)[0]).toBe(join(base, 'ext', 'dir'))
    expect(emptiedDirs(base, stale)).not.toContain(base)
  })

  it('never treats paths outside the recorded install folder as stale', () => {
    expect(staleFiles({ installPath: join(root, 'host'), files: [join(root, 'elsewhere', 'x')] }, [])).toEqual([])
  })

  it('does not delete a folder an earlier live link recorded when the copy now has files inside it', () => {
    const base = join(root, 'host')
    expect(staleFiles({ installPath: base, files: [join(base, 'ext')] }, [join(base, 'ext', 'a.js')])).toEqual([])
  })

  it('never reaches through a link into the workspace', () => {
    const base = join(root, 'host')
    const ws = join(root, 'ws')
    write(join(ws, 'main.jsx'))
    mkdirSync(base, { recursive: true })
    symlinkSync(ws, join(base, 'ext'), 'junction')
    expect(underLink(base, join(base, 'ext', 'main.jsx'))).toBe(true)
    expect(staleFiles({ installPath: base, files: [join(base, 'ext', 'main.jsx')] }, [join(base, 'ext')])).toEqual([])
  })
})

describe('status from the ledger (content hash)', () => {
  // cavalry/scripts is user-level (no host version needed) and lives under %APPDATA% / Application Support.
  const scriptsDir = () =>
    process.platform === 'win32'
      ? join(appData, 'Cavalry', 'Scripts')
      : join(process.env['HOME'] ?? root, 'Library', 'Application Support', 'Cavalry', 'Scripts')

  function setup(sourceType: 'workspace' | 'folder' | 'github' = 'workspace') {
    const toolDir = join(root, 'ws', 'My Tool')
    write(join(toolDir, 'tool.js'), 'v1')
    const tool = {
      id: 'my-tool',
      name: 'My Tool',
      version: '1.0.0',
      toolType: 'host_tool',
      host: 'cavalry',
      target: 'scripts',
      fileName: 'tool.js',
      installDetection: { method: 'file_exists', relativePath: 'tool.js' },
      _sourceType: sourceType,
      _toolDir: toolDir,
    } as unknown as ToolManifest
    const dir = scriptsDir()
    const installed = write(join(dir, 'tool.js'), 'v1')
    return { tool, toolDir, dir, installed }
  }

  const apps = {} as DetectedApps

  it('reports update_available when a copied workspace tool changed without a version bump', () => {
    const { tool, toolDir, dir, installed } = setup()
    upsertLedgerEntry({
      toolId: tool.id, version: '1.0.0', hostId: 'cavalry', hostVersion: '', installPath: dir,
      files: [installed], contentHash: hashToolDir(toolDir),
    })
    expect(checkInstallStatus(tool, apps)).toBe('installed')

    write(join(toolDir, 'tool.js'), 'v2')
    clearSourceHashCache()
    expect(checkInstallStatus(tool, apps)).toBe('update_available')
  })

  it('works for folder sources too, and ignores github (no local source)', () => {
    const f = setup('folder')
    upsertLedgerEntry({ toolId: f.tool.id, version: '1.0.0', hostId: 'cavalry', hostVersion: '', installPath: f.dir, files: [f.installed], contentHash: hashToolDir(f.toolDir) })
    write(join(f.toolDir, 'tool.js'), 'v2')
    clearSourceHashCache()
    expect(checkInstallStatus(f.tool, apps)).toBe('update_available')

    const g = { ...f.tool, _sourceType: 'github' } as ToolManifest
    expect(checkInstallStatus(g, apps)).toBe('installed')
  })

  it('live links are never compared by hash', () => {
    const { tool, toolDir, dir, installed } = setup()
    upsertLedgerEntry({ toolId: tool.id, version: '1.0.0', hostId: 'cavalry', hostVersion: '', installPath: dir, files: [installed], contentHash: 'stale', linked: true })
    write(join(toolDir, 'tool.js'), 'v2')
    clearSourceHashCache()
    expect(checkInstallStatus(tool, apps)).toBe('installed')
  })

  it('a version bump still wins; a recorded file that vanished means not installed', () => {
    const { tool, toolDir, dir, installed } = setup()
    upsertLedgerEntry({ toolId: tool.id, version: '0.9.0', hostId: 'cavalry', hostVersion: '', installPath: dir, files: [installed], contentHash: hashToolDir(toolDir) })
    expect(checkInstallStatus(tool, apps)).toBe('update_available')
    rmSync(installed)
    expect(checkInstallStatus(tool, apps)).toBe('not_installed')
  })
})

describe('uninstall removes exactly what was recorded', () => {
  const tool = {
    id: 'my-tool',
    name: 'My Tool',
    version: '1.0.0',
    toolType: 'host_tool',
    host: 'cavalry',
    target: 'scripts',
    fileName: 'tool.js',
    installDetection: { method: 'file_exists', relativePath: 'tool.js' },
  } as unknown as ToolManifest

  const dir = () =>
    process.platform === 'win32'
      ? join(appData, 'Cavalry', 'Scripts')
      : join(process.env['HOME'] ?? root, 'Library', 'Application Support', 'Cavalry', 'Scripts')

  it('deletes the recorded files and entry, leaves other files in the folder', async () => {
    const mine = write(join(dir(), 'tool.js'))
    const helper = write(join(dir(), 'extra', 'helper.js'))
    const other = write(join(dir(), 'someone-elses.js'))
    upsertLedgerEntry({ toolId: tool.id, version: '1.0.0', hostId: 'cavalry', hostVersion: '', installPath: dir(), files: [mine, helper] })

    const res = await uninstallTool(tool)
    expect(res.success).toBe(true)
    expect(existsSync(mine)).toBe(false)
    expect(existsSync(helper)).toBe(false)
    expect(existsSync(join(dir(), 'extra'))).toBe(false) // emptied folder cleaned up
    expect(existsSync(other)).toBe(true)
    expect(getLedgerEntries(tool.id)).toHaveLength(0)
  })

  it('falls back to the tool layout for installs with no recorded files', async () => {
    const mine = write(join(dir(), 'tool.js'))
    upsertLedgerEntry({ toolId: tool.id, version: '1.0.0', hostId: 'cavalry', hostVersion: '', installPath: dir() })
    expect((await uninstallTool(tool)).success).toBe(true)
    expect(existsSync(mine)).toBe(false)
  })

  it('works without any ledger entry (installed before the ledger)', async () => {
    const mine = write(join(dir(), 'tool.js'))
    expect((await uninstallTool(tool)).success).toBe(true)
    expect(existsSync(mine)).toBe(false)
    expect((await uninstallTool(tool)).success).toBe(false)
  })

  it('a legacy toolType uses the same resolver (cep_extension)', async () => {
    const cep = process.platform === 'win32' ? join(appData, 'Adobe', 'CEP', 'extensions') : join(process.env['HOME'] ?? root, 'Library', 'Application Support', 'Adobe', 'CEP', 'extensions')
    const ext = write(join(cep, 'my-cep', 'index.html'))
    const legacy = { id: 'my-cep', name: 'C', version: '1.0.0', toolType: 'cep_extension', installDetection: { method: 'folder_exists', relativePath: 'my-cep' } } as unknown as ToolManifest
    expect((await uninstallTool(legacy)).success).toBe(true)
    expect(existsSync(ext)).toBe(false)
    expect(existsSync(join(cep, 'my-cep'))).toBe(false)
  })

  it('removes a loader stub and keeps the workspace source', async () => {
    const ws = join(root, 'ws')
    const src = write(join(ws, 'tool.js'), 'source')
    const stub = write(join(dir(), 'tool.js'), loaderStub(src)!)
    upsertLedgerEntry({ toolId: tool.id, version: '1.0.0', hostId: 'cavalry', hostVersion: '', installPath: dir(), files: [stub], linked: true })
    expect((await uninstallTool(tool)).success).toBe(true)
    expect(existsSync(stub)).toBe(false)
    expect(readFileSync(src, 'utf8')).toBe('source')
  })

  it('never removes the workspace behind a live link', async () => {
    const ws = join(root, 'ws')
    write(join(ws, 'tool.js'), 'source')
    const scripts = dir()
    mkdirSync(scripts, { recursive: true })
    const linkDest = join(scripts, 'tool.js')
    let linked = true
    try {
      symlinkSync(join(ws, 'tool.js'), linkDest, 'file')
    } catch {
      linked = false // no Developer Mode: covered by the stub test in dev-link.test.ts
    }
    if (!linked) return
    upsertLedgerEntry({ toolId: tool.id, version: '1.0.0', hostId: 'cavalry', hostVersion: '', installPath: scripts, files: [linkDest], linked: true })
    expect((await uninstallTool(tool)).success).toBe(true)
    expect(existsSync(linkDest)).toBe(false)
    expect(readFileSync(join(ws, 'tool.js'), 'utf8')).toBe('source')
  })
})

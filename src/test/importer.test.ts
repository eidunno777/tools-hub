import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import AdmZip from 'adm-zip'
import {
  analyzeImports,
  importPath,
  generateInPlace,
  scanForUnmanaged,
  addToHubIgnore,
  repairManifestFile,
} from '../main/services/tool-importer'
import { readRawManifest, type AuthoringContext } from '../main/services/tool-publisher'
import { validateManifest } from '../main/services/catalog-scanner'

let root: string
let workspace: string
let incoming: string
let ctx: AuthoringContext

const AE = 'app.beginUndoGroup("x");\n// @version 2.3.0\n'

function write(path: string, text: string) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

const ictx = () => ({ author: 'Tester', existingIds: new Set<string>() })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-import-'))
  workspace = join(root, 'workspace')
  incoming = join(root, 'incoming')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(incoming, { recursive: true })
  ctx = { stateDir: join(root, 'state'), authorName: 'Tester' }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('analyzeImports', () => {
  it('analyses a loose file, folder and zip', () => {
    write(join(incoming, 'glow.jsx'), AE)
    write(join(incoming, 'Folder Tool', 'a.pyp'), 'import c4d')
    const zip = new AdmZip()
    zip.addFile('Zipped Tool/run.jsx', Buffer.from(AE))
    zip.addFile('__MACOSX/junk', Buffer.from('x'))
    zip.writeZip(join(incoming, 'Zipped Tool.zip'))

    const res = analyzeImports(
      [join(incoming, 'glow.jsx'), join(incoming, 'Folder Tool'), join(incoming, 'Zipped Tool.zip')],
      ictx()
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.items.map((i) => i.draft.kindKey)).toEqual(['ae-script', 'c4d-plugin', 'ae-script'])
    expect(res.items[2].isZip).toBe(true)
    expect(res.items[2].name).toBe('Zipped Tool')
    expect(res.items[2].fileCount).toBe(1)
  })

  it('expands a grouping folder into its tools', () => {
    write(join(incoming, 'Ae', 'One', 'one.jsx'), AE)
    write(join(incoming, 'Ae', 'Two', 'two.ffx'), '')
    const res = analyzeImports([join(incoming, 'Ae')], ictx())
    expect(res.ok && res.items.map((i) => i.name).sort()).toEqual(['One', 'Two'])
  })

  it('keeps ids unique across a batch', () => {
    write(join(incoming, 'a', 'Glow', 'x.jsx'), AE)
    write(join(incoming, 'b', 'Glow', 'x.jsx'), AE)
    const res = analyzeImports([join(incoming, 'a', 'Glow'), join(incoming, 'b', 'Glow')], ictx())
    expect(res.ok && res.items.map((i) => i.draft.manifest.id)).toEqual(['glow', 'glow-2'])
  })

  it('fails cleanly for a missing path', () => {
    expect(analyzeImports([join(incoming, 'nope')], ictx()).ok).toBe(false)
  })
})

describe('importPath', () => {
  it('copies a folder into the workspace, writes a valid manifest and leaves the original alone', () => {
    write(join(incoming, 'Glow Pack', 'glow.jsx'), AE)
    write(join(incoming, 'Glow Pack', 'node_modules', 'x.js'), '')
    const res = importPath(ctx, { path: join(incoming, 'Glow Pack'), targetDir: workspace, existingIds: new Set() })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(existsSync(join(res.toolDir, 'glow.jsx'))).toBe(true)
    expect(existsSync(join(res.toolDir, 'node_modules'))).toBe(false)
    expect(validateManifest(readRawManifest(res.toolDir))).toEqual([])
    expect(res.manifest.version).toBe('2.3.0')
    expect(existsSync(join(incoming, 'Glow Pack', 'glow.jsx'))).toBe(true)
    expect(existsSync(join(incoming, 'Glow Pack', 'tool.manifest.json'))).toBe(false)
  })

  it('wraps a loose file in its own folder', () => {
    write(join(incoming, 'glow.jsx'), AE)
    const res = importPath(ctx, {
      path: join(incoming, 'glow.jsx'),
      targetDir: workspace,
      overrides: { name: 'Pretty Glow' },
      existingIds: new Set(),
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.toolDir).toBe(join(workspace, 'Pretty Glow'))
    expect(existsSync(join(res.toolDir, 'glow.jsx'))).toBe(true)
    expect(res.manifest.id).toBe('pretty-glow')
    expect(res.manifest.fileName).toBe('glow.jsx')
    expect(existsSync(join(incoming, 'glow.jsx'))).toBe(true)
  })

  it('extracts a zip, stripping the wrapper folder and skipping unsafe entries', () => {
    const zip = new AdmZip()
    zip.addFile('Zipped/run.jsx', Buffer.from(AE))
    zip.addFile('Zipped/sub/data.txt', Buffer.from('hi'))
    zip.writeZip(join(incoming, 'Zipped.zip'))
    const res = importPath(ctx, { path: join(incoming, 'Zipped.zip'), targetDir: workspace, existingIds: new Set() })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(existsSync(join(res.toolDir, 'run.jsx'))).toBe(true)
    expect(existsSync(join(res.toolDir, 'sub', 'data.txt'))).toBe(true)
    expect(existsSync(join(res.toolDir, 'Zipped'))).toBe(false)
  })

  it('never writes outside the destination for zip-slip entries', () => {
    const zip = new AdmZip()
    zip.addFile('run.jsx', Buffer.from(AE))
    zip.addFile('../evil.txt', Buffer.from('x'))
    zip.writeZip(join(incoming, 'evil.zip'))
    const res = importPath(ctx, { path: join(incoming, 'evil.zip'), targetDir: workspace, existingIds: new Set() })
    expect(res.ok).toBe(true)
    expect(existsSync(join(workspace, 'evil.txt'))).toBe(false)
    expect(existsSync(join(root, 'evil.txt'))).toBe(false)
  })

  it('copies an already-managed folder as is and refuses duplicate ids', () => {
    write(join(incoming, 'Managed', 'run.jsx'), AE)
    write(
      join(incoming, 'Managed', 'tool.manifest.json'),
      JSON.stringify({ id: 'managed', name: 'Managed', version: '1.0.0' })
    )
    const ok = importPath(ctx, { path: join(incoming, 'Managed'), targetDir: workspace, existingIds: new Set() })
    expect(ok.ok).toBe(true)
    const dup = importPath(ctx, { path: join(incoming, 'Managed'), targetDir: workspace, existingIds: new Set(['managed']) })
    expect(dup.ok).toBe(false)
    if (!dup.ok) expect(dup.code).toBe('duplicate_id')
  })

  it('refuses items already inside the workspace', () => {
    write(join(workspace, 'Inside', 'x.jsx'), AE)
    const res = importPath(ctx, { path: join(workspace, 'Inside'), targetDir: workspace, existingIds: new Set() })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('already_there')
  })

  it('asks for a host when the type is unknown, then honours the choice', () => {
    write(join(incoming, 'mystery', 'a.py'), 'print(1)')
    const first = importPath(ctx, { path: join(incoming, 'mystery'), targetDir: workspace, existingIds: new Set() })
    expect(first.ok).toBe(false)
    if (!first.ok) expect(first.code).toBe('needs_host')
    const second = importPath(ctx, {
      path: join(incoming, 'mystery'),
      targetDir: workspace,
      kindKey: 'blender-addon',
      existingIds: new Set(),
    })
    expect(second.ok).toBe(true)
  })

  it('rejects a malformed version override', () => {
    write(join(incoming, 'glow.jsx'), AE)
    const res = importPath(ctx, {
      path: join(incoming, 'glow.jsx'),
      targetDir: workspace,
      overrides: { version: 'abc' },
      existingIds: new Set(),
    })
    expect(res.ok).toBe(false)
  })
})

describe('generateInPlace', () => {
  it('writes a manifest into a folder', () => {
    write(join(workspace, 'Tool', 'a.pyp'), 'import c4d')
    const res = generateInPlace(ctx, { path: join(workspace, 'Tool'), existingIds: new Set() })
    expect(res.ok).toBe(true)
    expect(validateManifest(readRawManifest(join(workspace, 'Tool')))).toEqual([])
  })

  it('moves a loose file into its own folder', () => {
    write(join(workspace, 'glow.jsx'), AE)
    const res = generateInPlace(ctx, { path: join(workspace, 'glow.jsx'), existingIds: new Set() })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(existsSync(join(workspace, 'glow.jsx'))).toBe(false)
    expect(existsSync(join(res.toolDir, 'glow.jsx'))).toBe(true)
    expect(existsSync(join(res.toolDir, 'tool.manifest.json'))).toBe(true)
  })

  it('refuses a folder that already has a manifest', () => {
    write(join(workspace, 'Tool', 'tool.manifest.json'), '{}')
    const res = generateInPlace(ctx, { path: join(workspace, 'Tool'), existingIds: new Set() })
    expect(res.ok).toBe(false)
  })
})

describe('scanForUnmanaged', () => {
  const opts = () => ({ author: 'T', existingIds: new Set<string>(), sourceId: 's', sourceLabel: 'Shared' })

  it('finds loose files, folders and tools inside grouping folders; skips managed, hidden and _ folders', () => {
    write(join(workspace, 'loose.jsx'), AE)
    write(join(workspace, 'Plain', 'a.pyp'), 'import c4d')
    write(join(workspace, 'Ae', 'Nested', 'n.ffx'), '')
    write(join(workspace, 'Ae', 'Managed', 'tool.manifest.json'), JSON.stringify({ id: 'm', name: 'M' }))
    write(join(workspace, 'Ae', 'Managed', 'm.jsx'), AE)
    write(join(workspace, '_examples', 'x', 'x.jsx'), AE)
    write(join(workspace, '.hidden', 'x.jsx'), AE)
    write(join(workspace, 'notes', 'readme.txt'), 'just notes')
    write(join(workspace, 'README.md'), '# hi')

    const found = scanForUnmanaged(workspace, opts())
    expect(found.map((f) => f.name).sort()).toEqual(['Loose', 'Nested', 'Plain'])
    expect(found.find((f) => f.name === 'Loose')?.isFile).toBe(true)
  })

  it('does not flag a grouping folder itself', () => {
    write(join(workspace, 'Ae', 'One', 'one.jsx'), AE)
    const found = scanForUnmanaged(workspace, opts())
    expect(found.map((f) => f.name)).toEqual(['One'])
  })

  it('honours .hubignore and addToHubIgnore', () => {
    write(join(workspace, 'Plain', 'a.pyp'), 'import c4d')
    write(join(workspace, 'Other', 'b.pyp'), 'import c4d')
    const added = addToHubIgnore(workspace, join(workspace, 'Plain'))
    expect(added.ok && added.pattern).toBe('Plain')
    // idempotent
    addToHubIgnore(workspace, join(workspace, 'Plain'))
    expect(readFileSync(join(workspace, '.hubignore'), 'utf-8').match(/Plain/g)).toHaveLength(1)
    expect(scanForUnmanaged(workspace, opts()).map((f) => f.name)).toEqual(['Other'])
  })

  it('rejects paths outside the source for .hubignore', () => {
    expect(addToHubIgnore(workspace, incoming).ok).toBe(false)
  })

  it('returns [] for a missing root', () => {
    expect(scanForUnmanaged(join(root, 'missing'), opts())).toEqual([])
  })
})

describe('repairManifestFile', () => {
  it('fills missing fields without changing id/name/version', () => {
    const dir = join(workspace, 'Broken')
    write(join(dir, 'glow.jsx'), AE)
    write(join(dir, 'tool.manifest.json'), JSON.stringify({ id: 'broken', name: 'Broken', version: '4.0.0' }))
    expect(validateManifest(readRawManifest(dir)).length).toBeGreaterThan(0)

    const res = repairManifestFile(ctx, join(dir, 'tool.manifest.json'))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.changed.length).toBeGreaterThan(0)
    expect(res.remainingErrors).toEqual([])
    const m = readRawManifest(dir)!
    expect(m.id).toBe('broken')
    expect(m.version).toBe('4.0.0')
    expect(m.toolType).toBe('jsx_script')
  })

  it('does nothing to a valid manifest', () => {
    write(join(workspace, 'Ok', 'a.pyp'), 'import c4d')
    generateInPlace(ctx, { path: join(workspace, 'Ok'), existingIds: new Set() })
    const res = repairManifestFile(ctx, join(workspace, 'Ok', 'tool.manifest.json'))
    expect(res.ok && res.changed).toEqual([])
  })

  it('reports unreadable JSON', () => {
    write(join(workspace, 'Bad', 'tool.manifest.json'), '{ nope')
    expect(repairManifestFile(ctx, join(workspace, 'Bad', 'tool.manifest.json')).ok).toBe(false)
  })
})

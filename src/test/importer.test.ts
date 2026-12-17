import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import AdmZip from 'adm-zip'
import {
  analyzeImports,
  importPath,
  importPathMany,
  generateInPlace,
  splitInPlace,
  inPlaceMoves,
  scanForUnmanaged,
  addToHubIgnore,
  repairManifestFile,
  replaceToolFiles,
} from '../main/services/tool-importer'
import { createTool, readRawManifest, writeRawManifest, type AuthoringContext } from '../main/services/tool-publisher'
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

describe('folders of loose scripts: package or split', () => {
  const five = (dir: string) => {
    for (let i = 1; i <= 5; i++) write(join(dir, `s${i}.jsx`), AE)
    write(join(dir, 'README.md'), '# notes')
  }

  it('describes 5 scripts as one package and offers a split into 5 tools', () => {
    five(join(incoming, 'Pack'))
    const res = analyzeImports([join(incoming, 'Pack')], ictx())
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.items).toHaveLength(1)
    const [it0] = res.items
    expect(it0.mode).toBe('package')
    expect(it0.draft.manifest.files).toHaveLength(5)
    expect(it0.split?.map((s) => s.name)).toEqual(['S1', 'S2', 'S3', 'S4', 'S5'])
    expect(new Set(it0.split?.map((s) => s.draft.manifest.id)).size).toBe(5)
  })

  it('offers no split for one script, and a split of stray plugins for several .pyp files', () => {
    write(join(incoming, 'One', 'a.jsx'), AE)
    write(join(incoming, 'Plug', 'a.pyp'), 'import c4d')
    write(join(incoming, 'Plug', 'b.pyp'), 'import c4d')
    const res = analyzeImports([join(incoming, 'One'), join(incoming, 'Plug')], ictx())
    expect(res.ok && res.items.map((i) => i.split?.length)).toEqual([undefined, 2])
  })

  it("analyzes with mode 'split' into one item per script", () => {
    five(join(incoming, 'Pack'))
    const res = analyzeImports([join(incoming, 'Pack')], ictx(), undefined, 'split')
    expect(res.ok && res.items.map((i) => i.isFile)).toEqual([true, true, true, true, true])
  })

  it('imports the folder as one package tool: every script in files, valid manifest', () => {
    five(join(incoming, 'Pack'))
    write(join(incoming, 'Pack', 'lib', 'util.jsx'), AE)
    const res = importPath(ctx, { path: join(incoming, 'Pack'), targetDir: workspace, existingIds: new Set() })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.manifest.files).toHaveLength(6)
    expect(res.manifest.fileName).toBeUndefined()
    expect(validateManifest(readRawManifest(res.toolDir))).toEqual([])
    for (const f of res.manifest.files!) expect(existsSync(join(res.toolDir, f.source))).toBe(true)
  })

  it('imports split mode as 5 separate tools via importPathMany, and refuses it in importPath', () => {
    five(join(incoming, 'Pack'))
    const single = importPath(ctx, { path: join(incoming, 'Pack'), targetDir: workspace, mode: 'split', existingIds: new Set() })
    expect(!single.ok && single.code).toBe('ambiguous')

    const res = importPathMany(ctx, { path: join(incoming, 'Pack'), targetDir: workspace, mode: 'split', existingIds: new Set() })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.tools).toHaveLength(5)
    expect(new Set(res.tools.map((t) => t.manifest.id)).size).toBe(5)
    for (const t of res.tools) expect(validateManifest(readRawManifest(t.toolDir))).toEqual([])
    expect(existsSync(join(incoming, 'Pack', 's1.jsx'))).toBe(true) // originals untouched
  })

  it('in place: a package writes one manifest and moves nothing; split moves each script into its own folder', () => {
    five(join(workspace, 'Pack'))
    const pkg = generateInPlace(ctx, { path: join(workspace, 'Pack'), existingIds: new Set() })
    expect(pkg.ok && pkg.manifest.files).toHaveLength(5)
    expect(existsSync(join(workspace, 'Pack', 's1.jsx'))).toBe(true)

    five(join(workspace, 'Other'))
    expect(inPlaceMoves(join(workspace, 'Other'), { author: 'T', existingIds: new Set() }, 'package')).toEqual([])
    expect(inPlaceMoves(join(workspace, 'Other'), { author: 'T', existingIds: new Set() }, 'split')).toHaveLength(5)
    const split = splitInPlace(ctx, { path: join(workspace, 'Other'), existingIds: new Set(['s1']) })
    expect(split.ok && split.tools).toHaveLength(5)
    expect(existsSync(join(workspace, 'Other', 's1.jsx'))).toBe(false)
    expect(existsSync(join(workspace, 'Other', 'S1', 's1.jsx'))).toBe(true)
    expect(existsSync(join(workspace, 'Other', 'Other.json'))).toBe(false)
  })

  it('never writes a manifest at the source root', () => {
    five(join(workspace, 'Pack'))
    const res = generateInPlace(ctx, { path: join(workspace, 'Pack'), sourceRoot: join(workspace, 'Pack'), existingIds: new Set() })
    expect(!res.ok && res.code).toBe('is_source_root')
    expect(existsSync(join(workspace, 'Pack', 'tool.manifest.json'))).toBe(false)
  })
})

describe('nested grouping folders', () => {
  it('looks through Studio/AE/Tool when a folder is dropped', () => {
    write(join(incoming, 'Studio', 'AE', 'Glow', 'glow.jsx'), AE)
    write(join(incoming, 'Studio', 'AE', 'Blur', 'blur.jsx'), AE)
    write(join(incoming, 'Studio', 'C4D', 'Rig', 'rig.pyp'), 'import c4d')
    const res = analyzeImports([join(incoming, 'Studio')], ictx())
    expect(res.ok && res.items.map((i) => i.name).sort()).toEqual(['Blur', 'Glow', 'Rig'])
  })

  it('stops after three levels', () => {
    write(join(incoming, 'a', 'b', 'c', 'Deep', 'deep.jsx'), AE)
    const res = analyzeImports([join(incoming, 'a')], ictx())
    // a, b and c are grouping levels 1-3; the tool folder sits at level 4 so c itself is the candidate
    expect(res.ok && res.items.map((i) => i.name)).toEqual(['C'])
  })

  it('finds nested unmanaged tools in a source scan', () => {
    write(join(workspace, 'Studio', 'AE', 'Glow', 'glow.jsx'), AE)
    write(join(workspace, 'Studio', 'AE', 'Managed', 'tool.manifest.json'), JSON.stringify({ id: 'm', name: 'M' }))
    const found = scanForUnmanaged(workspace, { author: 'T', existingIds: new Set(), sourceId: 's', sourceLabel: 'S' })
    expect(found.map((f) => f.name)).toEqual(['Glow'])
  })
})

describe('loose scripts of other hosts', () => {
  const opts = () => ({ author: 'T', existingIds: new Set<string>(), sourceId: 's', sourceLabel: 'Shared' })

  it('finds loose .py files for Cinema 4D and Blender, .js for Cavalry, and skips unrecognised ones', () => {
    write(join(workspace, 'rig.py'), 'import c4d\nfrom c4d import gui')
    write(join(workspace, 'cubes.py'), 'bl_info = {"name": "Cubes"}\nimport bpy')
    write(join(workspace, 'wiggle.js'), 'const id = api.create("rectangle", "r");')
    write(join(workspace, 'helper.py'), 'print(1)')
    write(join(workspace, 'notes.txt'), 'shopping list')
    const found = scanForUnmanaged(workspace, opts())
    const byName = Object.fromEntries(found.map((f) => [f.name, f.draft.kindKey]))
    expect(byName).toEqual({ Rig: 'c4d-script', Cubes: 'blender-addon', Wiggle: 'cavalry-script' })
  })

  it('finds a loose zip that holds a tool and unpacks it in place, setting the zip aside', () => {
    const zip = new AdmZip()
    zip.addFile('Fancy/run.jsx', Buffer.from(AE))
    zip.writeZip(join(workspace, 'Fancy.zip'))
    const found = scanForUnmanaged(workspace, opts())
    expect(found).toHaveLength(1)
    expect(found[0].isZip).toBe(true)

    const res = generateInPlace(ctx, { path: join(workspace, 'Fancy.zip'), existingIds: new Set() })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(existsSync(join(res.toolDir, 'run.jsx'))).toBe(true)
    expect(existsSync(join(workspace, 'Fancy.zip'))).toBe(false)
    expect(existsSync(join(workspace, '_archive', 'Fancy.zip'))).toBe(true)
    expect(scanForUnmanaged(workspace, opts())).toEqual([])
  })

  it('reports looseCount for a scanned folder with several scripts', () => {
    for (let i = 1; i <= 3; i++) write(join(workspace, 'Pack', `s${i}.jsx`), AE)
    const found = scanForUnmanaged(workspace, opts())
    expect(found).toHaveLength(1)
    expect(found[0].looseCount).toBe(3)
    expect(found[0].draft.manifest.files).toHaveLength(3)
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

describe('updating an existing tool', () => {
  const SCRIPT_V2 = 'app.beginUndoGroup("v2");\n'

  const makeTool = (name = 'Trim To Comp') => {
    const res = createTool(ctx, workspace, { kindKey: 'ae-script', name })
    if (!res.ok) throw new Error(res.error)
    const main = res.manifest.fileName as string
    return { dir: res.toolDir, id: res.manifest.id, main, ref: { id: res.manifest.id, name, dir: res.toolDir } }
  }
  const actx = (tools: Array<{ id: string; name: string; dir: string }>) => ({ ...ictx(), workspaceTools: tools })

  it('marks a dropped folder or zip with the same manifest id as an update, with a change count', () => {
    const t = makeTool()
    const folder = join(incoming, 'Trim Fixed')
    write(join(folder, t.main), SCRIPT_V2)
    write(join(folder, 'tool.manifest.json'), readFileSync(join(t.dir, 'tool.manifest.json'), 'utf-8'))
    const zip = new AdmZip()
    zip.addFile(t.main, Buffer.from(SCRIPT_V2))
    zip.addFile('tool.manifest.json', readFileSync(join(t.dir, 'tool.manifest.json')))
    zip.writeZip(join(incoming, 'fixed.zip'))

    const res = analyzeImports([folder, join(incoming, 'fixed.zip')], actx([t.ref]))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    for (const item of res.items) {
      expect(item.updatesToolId).toBe(t.id)
      expect(item.updatesToolName).toBe('Trim To Comp')
      expect(item.changedFiles).toBe(1)
    }
  })

  it('matches a loose file by name only when exactly one tool has it', () => {
    const a = makeTool('Alpha')
    const b = makeTool('Beta')
    write(join(a.dir, 'shared.txt'), 'a')
    write(join(b.dir, 'shared.txt'), 'b')
    write(join(incoming, a.main), SCRIPT_V2)
    write(join(incoming, 'shared.txt'), 'new')
    write(join(incoming, 'unknown.jsx'), AE)

    const res = analyzeImports(
      [join(incoming, a.main), join(incoming, 'shared.txt'), join(incoming, 'unknown.jsx')],
      actx([a.ref, b.ref])
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.items[0].updatesToolId).toBe(a.id)
    expect(res.items[0].changedFiles).toBe(1)
    expect(res.items[1].updatesToolId).toBeUndefined() // in two tools
    expect(res.items[2].updatesToolId).toBeUndefined() // in none
  })

  it('does not treat a workspace tool as an update to itself', () => {
    const t = makeTool()
    const res = analyzeImports([t.dir, join(t.dir, t.main)], actx([t.ref]))
    expect(res.ok && res.items.every((i) => i.updatesToolId === undefined)).toBe(true)
  })

  it('replaces files from a loose file, keeping id, version and every other file', () => {
    const t = makeTool()
    write(join(t.dir, 'lib', 'util.jsx'), 'old util')
    const before = readFileSync(join(t.dir, 'tool.manifest.json'), 'utf-8')
    write(join(incoming, t.main), SCRIPT_V2)

    const res = replaceToolFiles({ path: join(incoming, t.main), toolDir: t.dir })
    expect(res.ok && res.changed).toBe(1)
    expect(readFileSync(join(t.dir, t.main), 'utf-8')).toBe(SCRIPT_V2)
    expect(readFileSync(join(t.dir, 'lib', 'util.jsx'), 'utf-8')).toBe('old util')
    expect(readFileSync(join(t.dir, 'tool.manifest.json'), 'utf-8')).toBe(before)
  })

  it('keeps the version and id when a zip carries a different manifest version', () => {
    const t = makeTool()
    const m = readRawManifest(t.dir)!
    const zip = new AdmZip()
    zip.addFile('tool.manifest.json', Buffer.from(JSON.stringify({ ...m, version: '9.9.9', description: 'Better' })))
    zip.addFile(t.main, Buffer.from(SCRIPT_V2))
    zip.writeZip(join(incoming, 'v9.zip'))

    const res = replaceToolFiles({ path: join(incoming, 'v9.zip'), toolDir: t.dir })
    expect(res.ok && res.changed).toBe(2)
    const after = readRawManifest(t.dir)!
    expect(after.version).toBe(m.version)
    expect(after.id).toBe(m.id)
    expect(after.description).toBe('Better')
  })

  it('refuses a different tool, an invalid manifest and a file the tool does not have, changing nothing', () => {
    const t = makeTool()
    const before = readFileSync(join(t.dir, t.main), 'utf-8')
    const m = readRawManifest(t.dir)!

    const other = new AdmZip()
    other.addFile('tool.manifest.json', Buffer.from(JSON.stringify({ ...m, id: 'someone-else' })))
    other.writeZip(join(incoming, 'other.zip'))
    const r1 = replaceToolFiles({ path: join(incoming, 'other.zip'), toolDir: t.dir })
    expect(!r1.ok && r1.code).toBe('id_mismatch')

    const bad = new AdmZip()
    bad.addFile('tool.manifest.json', Buffer.from(JSON.stringify({ ...m, toolType: 'nonsense' })))
    bad.addFile(t.main, Buffer.from(SCRIPT_V2))
    bad.writeZip(join(incoming, 'bad.zip'))
    const r2 = replaceToolFiles({ path: join(incoming, 'bad.zip'), toolDir: t.dir })
    expect(!r2.ok && r2.code).toBe('invalid_manifest')
    expect(readFileSync(join(t.dir, t.main), 'utf-8')).toBe(before)

    write(join(incoming, 'nope.txt'), 'x')
    const r3 = replaceToolFiles({ path: join(incoming, 'nope.txt'), toolDir: t.dir })
    expect(!r3.ok && r3.code).toBe('no_match')
  })

  it('never writes outside the tool folder or ignored files', () => {
    const t = makeTool()
    const zip = new AdmZip()
    zip.addFile(t.main, Buffer.from(SCRIPT_V2))
    zip.addFile('../evil.txt', Buffer.from('x'))
    zip.addFile('.env', Buffer.from('SECRET=1'))
    zip.writeZip(join(incoming, 'evil.zip'))
    const res = replaceToolFiles({ path: join(incoming, 'evil.zip'), toolDir: t.dir })
    expect(res.ok).toBe(true)
    expect(existsSync(join(workspace, 'evil.txt'))).toBe(false)
    expect(existsSync(join(t.dir, '.env'))).toBe(false)
  })

  it('reports zero changes for an identical drop', () => {
    const t = makeTool()
    write(join(incoming, t.main), readFileSync(join(t.dir, t.main), 'utf-8'))
    const res = replaceToolFiles({ path: join(incoming, t.main), toolDir: t.dir })
    expect(res.ok && res.changed).toBe(0)
    writeRawManifest(t.dir, readRawManifest(t.dir)!) // manifest untouched by a no-op drop
  })
})

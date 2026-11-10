import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createIgnoreMatcher, DEFAULT_IGNORES, hashToolDir, listToolFiles } from '../main/services/tool-files'
import {
  createTool,
  publishTool,
  pullTool,
  validateToolDir,
  readRawManifest,
  diffToolDirs,
  type AuthoringContext,
} from '../main/services/tool-publisher'
import { getPublishRecord, savePublishRecord } from '../main/services/publish-state'
import { bumpSemver, compareSemver } from '../shared/semver'

let root: string
let workspace: string
let shared: string
let state: string
let ctx: AuthoringContext

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-test-'))
  workspace = join(root, 'workspace')
  shared = join(root, 'shared')
  state = join(root, 'state')
  for (const d of [workspace, shared, state]) mkdirSync(d, { recursive: true })
  ctx = { stateDir: state, authorName: 'Tester' }
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function makeAeScript(name = 'Cool Script') {
  const res = createTool(ctx, workspace, { kindKey: 'ae-script', name })
  if (!res.ok) throw new Error(res.error)
  return res
}

describe('semver', () => {
  it('bumps and compares', () => {
    expect(bumpSemver('1.2.3', 'patch')).toBe('1.2.4')
    expect(bumpSemver('1.2.3', 'minor')).toBe('1.3.0')
    expect(bumpSemver('1.2.3', 'major')).toBe('2.0.0')
    expect(bumpSemver('1.2.3', 'none')).toBe('1.2.3')
    expect(compareSemver('1.10.0', '1.9.9')).toBeGreaterThan(0)
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0)
  })
})

describe('ignore rules', () => {
  const m = createIgnoreMatcher(DEFAULT_IGNORES)
  it('ignores VCS, build, secrets and OS junk', () => {
    expect(m.ignores('.git', true)).toBe(true)
    expect(m.ignores('node_modules/x/index.js', false)).toBe(true)
    expect(m.ignores('.env', false)).toBe(true)
    expect(m.ignores('.env.local', false)).toBe(true)
    expect(m.ignores('sub/.DS_Store', false)).toBe(true)
    expect(m.ignores('debug.log', false)).toBe(true)
    expect(m.ignores('.cursor/rules/x.mdc', false)).toBe(true)
  })
  it('keeps real tool files', () => {
    expect(m.ignores('tool.manifest.json', false)).toBe(false)
    expect(m.ignores('scripts/run.jsx', false)).toBe(false)
    expect(m.ignores('environment.json', false)).toBe(false)
  })
  it('honours a custom pattern', () => {
    const c = createIgnoreMatcher([...DEFAULT_IGNORES, 'secret/', '*.psd'])
    expect(c.ignores('secret/a.txt', false)).toBe(true)
    expect(c.ignores('art/a.psd', false)).toBe(true)
    expect(c.ignores('art/a.png', false)).toBe(false)
  })
})

describe('createTool', () => {
  it('writes a valid manifest and starter file', () => {
    const res = makeAeScript()
    expect(readdirSync(res.toolDir)).toContain('tool.manifest.json')
    expect(res.manifest.id).toBe('cool-script')
    expect(res.manifest.author).toBe('Tester')
    const report = validateToolDir(res.toolDir)
    expect(report.errors).toEqual([])
  })

  it('refuses duplicates', () => {
    makeAeScript()
    const again = createTool(ctx, workspace, { kindKey: 'ae-script', name: 'Cool Script' })
    expect(again.ok).toBe(false)
  })

  it('rejects unknown kinds and bad ids', () => {
    expect(createTool(ctx, workspace, { kindKey: 'nope', name: 'x' }).ok).toBe(false)
    expect(createTool(ctx, workspace, { kindKey: 'ae-script', name: 'x', id: 'Bad Id' }).ok).toBe(false)
  })
})

describe('publishTool', () => {
  it('bumps the version in both copies, filters ignored files, and records state', () => {
    const t = makeAeScript()
    mkdirSync(join(t.toolDir, 'node_modules'))
    writeFileSync(join(t.toolDir, 'node_modules', 'junk.js'), 'x')
    writeFileSync(join(t.toolDir, '.env'), 'SECRET=1')

    const res = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 'shared', bump: 'patch' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.version).toBe('1.0.1')

    const published = readRawManifest(res.targetPath)!
    const local = readRawManifest(t.toolDir)!
    expect(published.version).toBe('1.0.1')
    expect(local.version).toBe('1.0.1')
    expect(published.publishedBy).toBe('Tester')
    expect(existsSync(join(res.targetPath, 'node_modules'))).toBe(false)
    expect(existsSync(join(res.targetPath, '.env'))).toBe(false)

    const rec = getPublishRecord(state, 'cool-script')!
    expect(rec.hash).toBe(hashToolDir(t.toolDir))
    // No leftovers (tmp dirs, locks) in the shared folder.
    expect(readdirSync(shared)).toEqual(['Ae'])
    expect(readdirSync(join(shared, 'Ae'))).toEqual(['Cool Script'])
    expect(res.targetPath).toBe(join(shared, 'Ae', 'Cool Script'))
  })

  it('reuses an existing category folder regardless of case', () => {
    const t = makeAeScript()
    mkdirSync(join(shared, 'AE'))
    const res = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    expect(res.ok).toBe(true)
    expect(readdirSync(shared)).toEqual(['AE'])
  })

  it('moves a copy published loose at the top level into its category folder', () => {
    const t = makeAeScript()
    cpSync(t.toolDir, join(shared, 'Cool Script'), { recursive: true })
    savePublishRecord(state, { toolId: 'cool-script', version: '1.0.0', hash: 'x', targetSourceId: 's', targetPath: join(shared, 'Cool Script'), publishedAt: '' })
    const res = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    expect(res.ok).toBe(true)
    expect(readdirSync(shared)).toEqual(['Ae'])
  })

  it('detects local edits via the content hash', () => {
    const t = makeAeScript()
    publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    const rec = getPublishRecord(state, 'cool-script')!
    expect(hashToolDir(t.toolDir)).toBe(rec.hash)
    writeFileSync(join(t.toolDir, 'cool-script.jsx'), '// edited')
    expect(hashToolDir(t.toolDir)).not.toBe(rec.hash)
  })

  it('autofills fileName and relativePath from the folder contents', () => {
    const t = makeAeScript()
    const manifestPath = join(t.toolDir, 'tool.manifest.json')
    const man = JSON.parse(readFileSync(manifestPath, 'utf-8'))
    // Author renamed the script after creation.
    rmSync(join(t.toolDir, 'cool-script.jsx'))
    writeFileSync(join(t.toolDir, 'renamed.jsx'), '// hi')
    writeFileSync(manifestPath, JSON.stringify(man))

    const res = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    expect(res.ok).toBe(true)
    const out = readRawManifest(t.toolDir)!
    expect(out.fileName).toBe('renamed.jsx')
    expect((out.installDetection as { relativePath: string }).relativePath).toBe('renamed.jsx')
  })

  it('refuses when the shared copy is newer, and force overrides', () => {
    const t = makeAeScript()
    const first = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    if (!first.ok) throw new Error('setup')
    // A teammate publishes 1.5.0 directly into the shared folder.
    const theirs = readRawManifest(first.targetPath)!
    theirs.version = '1.5.0'
    writeFileSync(join(first.targetPath, 'tool.manifest.json'), JSON.stringify(theirs))

    const blocked = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.code).toBe('newer_remote')
    expect(readRawManifest(t.toolDir)!.version).toBe('1.0.1') // not consumed

    const forced = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch', force: true })
    expect(forced.ok).toBe(true)
  })

  it('pulls a newer shared copy into the workspace', () => {
    const t = makeAeScript()
    const first = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    if (!first.ok) throw new Error('setup')
    writeFileSync(join(first.targetPath, 'cool-script.jsx'), '// from teammate')
    const theirs = readRawManifest(first.targetPath)!
    theirs.version = '1.1.0'
    writeFileSync(join(first.targetPath, 'tool.manifest.json'), JSON.stringify(theirs))

    expect(diffToolDirs(t.toolDir, first.targetPath).modified).toContain('cool-script.jsx')
    const pulled = pullTool(ctx, t.toolDir, first.targetPath, 's')
    expect(pulled.ok).toBe(true)
    expect(readFileSync(join(t.toolDir, 'cool-script.jsx'), 'utf-8')).toBe('// from teammate')
    expect(getPublishRecord(state, 'cool-script')!.version).toBe('1.1.0')
  })

  it('refuses a different tool occupying the same folder name', () => {
    const t = makeAeScript()
    mkdirSync(join(shared, 'Ae', 'Cool Script'), { recursive: true })
    writeFileSync(join(shared, 'Ae', 'Cool Script', 'tool.manifest.json'), JSON.stringify({ id: 'someone-else', version: '1.0.0' }))
    const res = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('id_clash')
  })

  it('refuses while a fresh lock exists', () => {
    const t = makeAeScript()
    writeFileSync(join(shared, '.Cool Script.publish.lock'), JSON.stringify({ by: 'teammate' }))
    const res = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.code).toBe('locked')
  })

  it('rejects an invalid manifest without touching the shared folder', () => {
    const t = makeAeScript()
    const p = join(t.toolDir, 'tool.manifest.json')
    const m = JSON.parse(readFileSync(p, 'utf-8'))
    m.toolType = 'not_a_type'
    writeFileSync(p, JSON.stringify(m))
    const res = publishTool(ctx, { toolDir: t.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    expect(res.ok).toBe(false)
    expect(readdirSync(shared)).toEqual([])
  })
})

describe('listToolFiles', () => {
  it('is sorted and forward-slashed', () => {
    const t = makeAeScript()
    mkdirSync(join(t.toolDir, 'lib'))
    writeFileSync(join(t.toolDir, 'lib', 'a.jsx'), '')
    const files = listToolFiles(t.toolDir)
    expect(files).toContain('lib/a.jsx')
    expect([...files].sort()).toEqual(files)
  })
})

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const failIds = new Set<string>()

vi.mock('../main/services/tool-publisher', async (orig) => {
  const real = await orig<typeof import('../main/services/tool-publisher')>()
  return {
    ...real,
    writeRawManifest: (dir: string, manifest: Record<string, unknown>) => {
      if (failIds.has(String(manifest.id))) throw new Error('disk said no')
      return real.writeRawManifest(dir, manifest as never)
    },
  }
})

import { analyzeImports, fingerprintPath, generateInPlace, importPathMany, splitInPlace } from '../main/services/tool-importer'
import type { AuthoringContext } from '../main/services/tool-publisher'

const AE = 'app.beginUndoGroup("x");\n// @version 2.3.0\n'
let root: string
let workspace: string
let incoming: string
let ctx: AuthoringContext

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}
const three = (dir: string): void => {
  for (const n of ['a', 'b', 'c']) write(join(dir, `${n}.jsx`), AE)
}

beforeEach(() => {
  failIds.clear()
  root = mkdtempSync(join(tmpdir(), 'hub-fidelity-'))
  workspace = join(root, 'workspace')
  incoming = join(root, 'incoming')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(incoming, { recursive: true })
  ctx = { stateDir: join(root, 'state'), authorName: 'Tester' }
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('Copy + Split with a chosen kind', () => {
  it('previews and imports one tool per script when the host is forced', () => {
    three(join(incoming, 'Pack'))
    const res = analyzeImports([join(incoming, 'Pack')], { author: 'T', existingIds: new Set() }, 'ae-script', 'split')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.items).toHaveLength(3)
    const pkg = analyzeImports([join(incoming, 'Pack')], { author: 'T', existingIds: new Set() }, 'ae-script')
    expect(pkg.ok && pkg.items[0].split).toHaveLength(3)

    const imp = importPathMany(ctx, { path: join(incoming, 'Pack'), targetDir: workspace, kindKey: 'ae-script', mode: 'split', existingIds: new Set() })
    expect(imp.ok && imp.tools).toHaveLength(3)
    expect(imp.ok && imp.failures).toEqual([])
  })
})

describe('executing what was reviewed', () => {
  it('fingerprint changes when a file changes', () => {
    write(join(incoming, 'Pack', 'a.jsx'), AE)
    const before = fingerprintPath(join(incoming, 'Pack'))
    expect(fingerprintPath(join(incoming, 'Pack'))).toBe(before)
    write(join(incoming, 'Pack', 'a.jsx'), AE + '// edited\n')
    utimesSync(join(incoming, 'Pack', 'a.jsx'), new Date(), new Date(Date.now() + 5000))
    expect(fingerprintPath(join(incoming, 'Pack'))).not.toBe(before)
  })

  it('refuses when the files now produce other tools than the review showed', () => {
    three(join(incoming, 'Pack'))
    const res = importPathMany(ctx, {
      path: join(incoming, 'Pack'),
      targetDir: workspace,
      kindKey: 'ae-script',
      mode: 'split',
      existingIds: new Set(),
      expectedIds: ['a', 'b'],
    })
    expect(!res.ok && res.code).toBe('changed')
    expect(readdirSync(workspace)).toEqual([])
  })

  it('accepts the exact list that was reviewed', () => {
    three(join(incoming, 'Pack'))
    const res = importPathMany(ctx, {
      path: join(incoming, 'Pack'),
      targetDir: workspace,
      kindKey: 'ae-script',
      mode: 'split',
      existingIds: new Set(),
      expectedIds: ['c', 'b', 'a'],
    })
    expect(res.ok && res.tools).toHaveLength(3)
  })
})

describe('failures are reported, not hidden', () => {
  it('copy: returns the tools that worked and names the one that did not', () => {
    three(join(incoming, 'Pack'))
    failIds.add('b')
    const res = importPathMany(ctx, { path: join(incoming, 'Pack'), targetDir: workspace, kindKey: 'ae-script', mode: 'split', existingIds: new Set() })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.tools.map((t) => t.manifest.id).sort()).toEqual(['a', 'c'])
    expect(res.failures).toHaveLength(1)
    expect(res.failures[0].path).toContain('b.jsx')
  })

  it('every item failing is an error that lists them all', () => {
    three(join(incoming, 'Pack'))
    for (const id of ['a', 'b', 'c']) failIds.add(id)
    const res = importPathMany(ctx, { path: join(incoming, 'Pack'), targetDir: workspace, kindKey: 'ae-script', mode: 'split', existingIds: new Set() })
    expect(res.ok).toBe(false)
    expect(!res.ok && res.details).toHaveLength(3)
  })
})

describe('in-place moves are undone on failure', () => {
  it('puts the script back and leaves no half-made folder', () => {
    write(join(workspace, 'solo.jsx'), AE)
    failIds.add('solo')
    const res = generateInPlace(ctx, { path: join(workspace, 'solo.jsx'), kindKey: 'ae-script', existingIds: new Set() })
    expect(res.ok).toBe(false)
    expect(existsSync(join(workspace, 'solo.jsx'))).toBe(true)
    expect(readdirSync(workspace)).toEqual(['solo.jsx'])
  })

  it('split: one failing script stays put, the rest move', () => {
    three(join(workspace, 'Pack'))
    failIds.add('b')
    const res = splitInPlace(ctx, { path: join(workspace, 'Pack'), kindKey: 'ae-script', existingIds: new Set() })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.tools).toHaveLength(2)
    expect(res.failures).toHaveLength(1)
    expect(existsSync(join(workspace, 'Pack', 'b.jsx'))).toBe(true)
    expect(existsSync(join(workspace, 'Pack', 'a.jsx'))).toBe(false)
  })
})

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { MAX_SNAPSHOTS, listSnapshots, revertTool, snapshotTool } from '../main/services/tool-snapshots'

let root: string
let userData: string
let tool: string

const write = (rel: string, text: string): void => {
  mkdirSync(join(tool, ...rel.split('/').slice(0, -1)), { recursive: true })
  writeFileSync(join(tool, ...rel.split('/')), text)
}
const read = (rel: string): string => readFileSync(join(tool, ...rel.split('/')), 'utf-8')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-snap-'))
  userData = join(root, 'userData')
  tool = join(root, 'ws', 'My Tool')
  mkdirSync(tool, { recursive: true })
  write('tool.manifest.json', '{"id":"my-tool"}')
  write('main.jsx', 'v1')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('tool snapshots', () => {
  it('copies the tool folder under <userData>/snapshots/<id>/<timestamp>', () => {
    write('lib/util.jsx', 'u')
    const s = snapshotTool('my-tool', tool, userData)
    expect(s.dir.startsWith(join(userData, 'snapshots', 'my-tool'))).toBe(true)
    expect(readFileSync(join(s.dir, 'main.jsx'), 'utf-8')).toBe('v1')
    expect(readFileSync(join(s.dir, 'lib', 'util.jsx'), 'utf-8')).toBe('u')
    expect(s.fileCount).toBe(3)
    expect(listSnapshots('my-tool', userData).map((x) => x.id)).toEqual([s.id])
  })

  it('leaves out files the hub never stores', () => {
    write('.env', 'SECRET=1')
    write('node_modules/x/index.js', 'x')
    const s = snapshotTool('my-tool', tool, userData)
    expect(existsSync(join(s.dir, '.env'))).toBe(false)
    expect(existsSync(join(s.dir, 'node_modules'))).toBe(false)
  })

  it('keeps at most 5 snapshots and prunes the oldest', () => {
    const ids: string[] = []
    for (let i = 0; i < 8; i++) {
      write('main.jsx', `v${i}`)
      ids.push(snapshotTool('my-tool', tool, userData).id)
    }
    const kept = listSnapshots('my-tool', userData)
    expect(kept).toHaveLength(MAX_SNAPSHOTS)
    expect(kept.map((s) => s.id)).toEqual(ids.slice(-MAX_SNAPSHOTS).reverse())
    expect(readFileSync(join(kept[0].dir, 'main.jsx'), 'utf-8')).toBe('v7')
  })

  it('does not add a snapshot when nothing changed since the last one', () => {
    const a = snapshotTool('my-tool', tool, userData)
    const b = snapshotTool('my-tool', tool, userData)
    expect(b.id).toBe(a.id)
    expect(listSnapshots('my-tool', userData)).toHaveLength(1)
  })

  it('rejects tool ids that could escape the snapshot folder', () => {
    expect(() => snapshotTool('../evil', tool, userData)).toThrow(/Invalid tool id/)
    expect(() => listSnapshots('a/b', userData)).toThrow(/Invalid tool id/)
  })

  it('has nothing to list for an unknown tool', () => {
    expect(listSnapshots('ghost', userData)).toEqual([])
  })
})

describe('revertTool', () => {
  it('restores the latest snapshot: edits, deletions and additions', () => {
    snapshotTool('my-tool', tool, userData)
    write('main.jsx', 'v2')
    write('added.jsx', 'new')
    rmSync(join(tool, 'tool.manifest.json'))

    const res = revertTool('my-tool', tool, userData)
    expect(res.ok).toBe(true)
    expect(read('main.jsx')).toBe('v1')
    expect(read('tool.manifest.json')).toBe('{"id":"my-tool"}')
    expect(existsSync(join(tool, 'added.jsx'))).toBe(false)
  })

  it('leaves ignored files alone', () => {
    snapshotTool('my-tool', tool, userData)
    write('main.jsx', 'v2')
    write('.env', 'SECRET=1')
    expect(revertTool('my-tool', tool, userData).ok).toBe(true)
    expect(read('.env')).toBe('SECRET=1')
  })

  it('snapshots the current state first, so reverting again swaps back', () => {
    snapshotTool('my-tool', tool, userData)
    write('main.jsx', 'v2')

    const first = revertTool('my-tool', tool, userData)
    expect(first.ok && first.previous.id).toBeTruthy()
    expect(read('main.jsx')).toBe('v1')

    expect(revertTool('my-tool', tool, userData).ok).toBe(true)
    expect(read('main.jsx')).toBe('v2')
    expect(revertTool('my-tool', tool, userData).ok).toBe(true)
    expect(read('main.jsx')).toBe('v1')
  })

  it('reports when there is nothing to revert', () => {
    const none = revertTool('my-tool', tool, userData)
    expect(none.ok).toBe(false)
    expect(!none.ok && none.error).toContain('no earlier version')

    snapshotTool('my-tool', tool, userData)
    const same = revertTool('my-tool', tool, userData)
    expect(same.ok).toBe(false)
    expect(!same.ok && same.error).toContain('nothing to revert')
  })
})

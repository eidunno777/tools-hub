import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { forgetSeen, markSeen, readSeen, unseenIds } from '../main/services/workspace-seen'

let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hub-seen-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('workspace seen list', () => {
  it('the first scan is a baseline: nothing is new', () => {
    expect(unseenIds(dir, '/ws', ['a', 'b'])).toEqual([])
    expect(readSeen(dir)).toEqual({ path: '/ws', ids: ['a', 'b'] })
  })

  it('a tool added after the baseline is new until it is marked seen', () => {
    unseenIds(dir, '/ws', ['a'])
    expect(unseenIds(dir, '/ws', ['a', 'c'])).toEqual(['c'])
    markSeen(dir, '/ws', ['c'])
    expect(unseenIds(dir, '/ws', ['a', 'c'])).toEqual([])
  })

  it('an imported tool marked seen before the rescan is not auto-installed', () => {
    unseenIds(dir, '/ws', ['a'])
    markSeen(dir, '/ws', ['imported'])
    expect(unseenIds(dir, '/ws', ['a', 'imported'])).toEqual([])
  })

  it('marking before any baseline writes nothing, so existing tools are not mass-installed later', () => {
    markSeen(dir, '/ws', ['imported'])
    expect(existsSync(join(dir, 'workspace-seen.json'))).toBe(false)
    expect(unseenIds(dir, '/ws', ['old1', 'old2', 'imported'])).toEqual([])
  })

  it('a different workspace gets its own baseline', () => {
    unseenIds(dir, '/ws', ['a'])
    markSeen(dir, '/other', ['x'])
    expect(readSeen(dir)?.ids).toEqual(['a'])
    expect(unseenIds(dir, '/other', ['x', 'y'])).toEqual([])
  })

  it('forgetSeen makes a deleted tool id new again', () => {
    unseenIds(dir, '/ws', ['a', 'b'])
    forgetSeen(dir, 'b')
    expect(unseenIds(dir, '/ws', ['a', 'b'])).toEqual(['b'])
  })
})

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { canRemoveShared, insideAnyRoot } from '../main/services/shared-author'
import { createTool, publishTool, type AuthoringContext } from '../main/services/tool-publisher'
import { getPublishRecord, savePublishRecord } from '../main/services/publish-state'

describe('canRemoveShared', () => {
  const rec = (over = {}) => ({ toolId: 't', version: '1', hash: 'h', targetSourceId: 's', targetPath: '/shared/Ae/T', publishedAt: '', ...over })

  it('allows a machine that published the tool, even if the name changed', () => {
    expect(canRemoveShared({ publishedBy: 'Someone' }, 'Me', rec({ publishedHere: true }), '/shared/Ae/T').ok).toBe(true)
  })
  it('does not trust a record from pulling or copying', () => {
    expect(canRemoveShared({ publishedBy: 'Someone' }, 'Me', rec(), '/shared/Ae/T').ok).toBe(false)
  })
  it('matches author name case-insensitively, preferring publishedBy', () => {
    expect(canRemoveShared({ publishedBy: ' eddie ', author: 'x' }, 'Eddie', undefined, '/d').ok).toBe(true)
    expect(canRemoveShared({ publishedBy: 'Other', author: 'Eddie' }, 'Eddie', undefined, '/d').ok).toBe(false)
  })
  it('refuses when no author is recorded', () => {
    expect(canRemoveShared({}, 'Eddie', undefined, '/d').ok).toBe(false)
  })
})

describe('insideAnyRoot', () => {
  it('is strict about containment', () => {
    expect(insideAnyRoot(join('/s', 'Ae', 'T'), ['/s'])).toBe(true)
    expect(insideAnyRoot('/s', ['/s'])).toBe(false)
    expect(insideAnyRoot('/other/T', ['/s'])).toBe(false)
  })
})

describe('publish over another author', () => {
  let root: string
  let workspace: string
  let shared: string
  let state: string
  const mk = (authorName: string): AuthoringContext => ({ stateDir: state, authorName })
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'hub-author-'))
    workspace = join(root, 'ws')
    shared = join(root, 'shared')
    state = join(root, 'state')
    for (const d of [workspace, shared, state]) mkdirSync(d, { recursive: true })
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('warns unless forced, and marks own publishes as publishedHere', () => {
    const made = createTool(mk('Alice'), workspace, { kindKey: 'ae-script', name: 'Cool Script' })
    if (!made.ok) throw new Error(made.error)
    const first = publishTool(mk('Alice'), { toolDir: made.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    expect(first.ok).toBe(true)
    expect(getPublishRecord(state, 'cool-script')?.publishedHere).toBe(true)

    // Bob has an edited copy (record without publishedHere, as after pulling).
    savePublishRecord(state, { ...getPublishRecord(state, 'cool-script')!, publishedHere: undefined })
    const blocked = publishTool(mk('Bob'), { toolDir: made.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch' })
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) expect(blocked.code).toBe('other_author')

    const forced = publishTool(mk('Bob'), { toolDir: made.toolDir, targetDir: shared, targetSourceId: 's', bump: 'patch', force: true })
    expect(forced.ok).toBe(true)
  })
})

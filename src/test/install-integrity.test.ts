import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createHash } from 'crypto'
import type { ToolManifest } from '../shared/types'
import type { ToolSourceService } from '../main/sources/types'
import { resolveToolSource } from '../main/services/install-source'
import { ChecksumMismatchError, verifySha256 } from '../main/services/update-utils'

const tool = (extra: Partial<ToolManifest> = {}): ToolManifest => ({ id: 'glow', name: 'Glow', _sourceId: 'gh', ...extra }) as ToolManifest

const source = (id: string, fetch: ToolSourceService['fetch']): ToolSourceService & { calls: number } => {
  const s = { id, label: id, trust: 'trusted' as const, list: async () => [], calls: 0, fetch: async (t: ToolManifest) => { s.calls++; return fetch(t) } }
  return s
}

let dir = ''
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

describe('verifySha256', () => {
  it('throws ChecksumMismatchError for a different file and passes for the right one', async () => {
    dir = mkdtempSync(join(tmpdir(), 'hub-sha-'))
    const file = join(dir, 'a.zip')
    writeFileSync(file, 'hello')
    await expect(verifySha256(file, createHash('sha256').update('hello').digest('hex'))).resolves.toBeUndefined()
    await expect(verifySha256(file, '0'.repeat(64))).rejects.toBeInstanceOf(ChecksumMismatchError)
  })
})

describe('resolveToolSource', () => {
  it('a checksum mismatch stops the install and never tries another source', async () => {
    const gh = source('gh', async () => { throw new ChecksumMismatchError() })
    const other = source('other', async () => '/somewhere/glow')
    const res = await resolveToolSource(tool(), [other, gh])
    expect(res.ok).toBe(false)
    expect(other.calls).toBe(0)
  })

  it("uses only the tool's own source when it is available, even if it has nothing", async () => {
    const gh = source('gh', async () => null)
    const other = source('other', async () => '/somewhere/glow')
    const res = await resolveToolSource(tool(), [other, gh])
    expect(res).toEqual({ ok: true, path: null })
    expect(other.calls).toBe(0)
  })

  it('returns the own source path', async () => {
    const gh = source('gh', async () => '/cache/glow')
    expect(await resolveToolSource(tool(), [gh])).toEqual({ ok: true, path: '/cache/glow', sourceId: 'gh' })
  })

  it('falls back to the other sources only when the own source is not there at all', async () => {
    const other = source('other', async () => '/somewhere/glow')
    const res = await resolveToolSource(tool({ _sourceId: 'gone' }), [other])
    expect(res.ok && res.path).toBe('/somewhere/glow')
  })

  it('a source that throws something else is a miss, not a crash', async () => {
    const gh = source('gh', async () => { throw new Error('network down') })
    expect(await resolveToolSource(tool(), [gh])).toEqual({ ok: true, path: null })
  })
})

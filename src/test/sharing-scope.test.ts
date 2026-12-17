import { describe, it, expect } from 'vitest'
import { join } from 'path'
import { tmpdir } from 'os'
import { inPlaceScope, isNetworkPath } from '../main/services/sharing-scope'
import { isShareTarget, type ToolSource } from '../shared/settings-types'

const base = join(tmpdir(), 'scope-test')
const ctx = {
  folderSources: [join(base, 'shared')],
  cloudRoots: [join(base, 'Drive')],
  hostToolDirs: [join(base, 'AE', 'Scripts')],
}

describe('inPlaceScope', () => {
  it('allows folders inside a shared folder source', () => {
    expect(inPlaceScope(join(base, 'shared', 'Glow'), ctx).allowed).toBe(true)
  })

  it('allows folders inside a cloud root', () => {
    const r = inPlaceScope(join(base, 'Drive', 'Tools', 'Glow'), ctx)
    expect(r.allowed && r.via).toBe('cloud')
  })

  it('refuses a plain local folder and says how to share instead', () => {
    const r = inPlaceScope(join(base, 'Desktop', 'my scripts'), ctx)
    expect(r.allowed).toBe(false)
    expect(!r.allowed && r.message).toContain('Publish')
  })

  it('refuses host tool folders even when they sit inside a synced folder', () => {
    const r = inPlaceScope(join(base, 'AE', 'Scripts', 'Glow.jsx'), { ...ctx, folderSources: [base] })
    expect(!r.allowed && r.reason).toBe('host')
  })

  it('refuses a folder that contains a host tool folder', () => {
    expect(inPlaceScope(join(base, 'AE'), ctx).allowed).toBe(false)
  })

  it('does not treat a sibling with the same prefix as inside', () => {
    expect(inPlaceScope(join(base, 'shared-other', 'x'), ctx).allowed).toBe(false)
  })
})

describe('isNetworkPath', () => {
  it.runIf(process.platform === 'win32')('recognises UNC shares', () => {
    expect(isNetworkPath('\\\\server\\share\\Tools')).toBe(true)
    expect(isNetworkPath('\\\\?\\UNC\\server\\share\\Tools')).toBe(true)
    expect(isNetworkPath('\\\\?\\C:\\Tools')).toBe(false)
    expect(isNetworkPath(base)).toBe(false)
  })
})

describe('isShareTarget', () => {
  const folder = (extra: Partial<ToolSource>): ToolSource => ({ id: 'f', type: 'folder', path: 'x', enabled: true, trust: 'untrusted', ...extra })

  it('a folder an import registered is not a share destination by itself', () => {
    expect(isShareTarget(folder({ origin: 'import' }))).toBe(false)
    expect(isShareTarget(folder({ origin: 'user' }))).toBe(true)
    expect(isShareTarget(folder({}))).toBe(true)
  })

  it('but is once the artist chose it', () => {
    expect(isShareTarget(folder({ origin: 'import' }), 'f')).toBe(true)
  })
})

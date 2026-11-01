import { describe, it, expect } from 'vitest'
import { isAbsolute } from 'path'
import { getAdapter, resolveHostToolDir, hostTargetNeedsVersion } from '../main/hosts/registry'

const fake = (p: string) => (process.platform === 'win32' ? `C:\\Fake\\${p}` : `/fake/${p}`)

describe('new host adapters', () => {
  it.each([
    ['unreal', 'plugins', fake('UE_5.4'), /Marketplace$/],
    ['unreal', 'python', fake('UE_5.4'), /Python$/],
    ['zbrush', 'plugins', fake('ZBrush 2025'), /ZPlugs64$/],
    ['zbrush', 'scripts', fake('ZBrush 2025'), /ZScripts$/],
  ])('%s/%s resolves inside the host install', (host, target, appPath, re) => {
    const dir = resolveHostToolDir(host, target, appPath)
    expect(dir).toMatch(re)
    expect(dir!.startsWith(appPath)).toBe(true)
    expect(hostTargetNeedsVersion(host, target)).toBe(true)
  })

  it.each([
    ['touchdesigner', 'palette'],
    ['touchdesigner', 'plugins'],
    ['cavalry', 'scripts'],
    ['premiere', 'cep'],
    ['premiere', 'uxp'],
    ['premiere', 'plugins'],
    ['unity', 'asset-store'],
    ['photoshop', 'user-scripts'],
  ])('%s/%s is user-level (absolute, no version needed)', (host, target) => {
    expect(hostTargetNeedsVersion(host, target)).toBe(false)
    expect(isAbsolute(resolveHostToolDir(host, target)!)).toBe(true)
  })

  it('unity packages/assets require a project folder', () => {
    expect(resolveHostToolDir('unity', 'packages', fake('2022.3.10f1'))).toBeNull()
  })

  it('unknown host or target returns null', () => {
    expect(resolveHostToolDir('nope', 'plugins')).toBeNull()
    expect(resolveHostToolDir('zbrush', 'nope', fake('ZBrush 2025'))).toBeNull()
  })

  it('all six requested hosts are registered', () => {
    for (const id of ['unreal', 'unity', 'cavalry', 'premiere', 'zbrush', 'touchdesigner']) {
      expect(getAdapter(id)?.id).toBe(id)
    }
  })
})

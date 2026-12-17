import { describe, it, expect } from 'vitest'
import { isAbsolute, join } from 'path'
import {
  getAdapter,
  hostToolDirs,
  hostVersionLabel,
  resolveHostToolDir,
  hostTargetNeedsVersion,
  toolHostTarget,
} from '../main/hosts/registry'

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
    ['nuke', 'gizmos'],
    ['nuke', 'python'],
    ['premiere', 'cep'],
    ['premiere', 'uxp'],
    ['premiere', 'plugins'],
    ['unity', 'asset-store'],
    ['aftereffects', 'cep'],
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

describe('built-in hosts are data', () => {
  it.each(['aftereffects', 'cinema4d', 'houdini', 'photoshop', 'illustrator', 'blender', 'premiere', 'zbrush', 'unreal', 'unity', 'cavalry', 'touchdesigner', 'nuke'])(
    '%s exposes a host definition with path templates',
    (id) => {
      const def = getAdapter(id)!.def
      expect(def?.id).toBe(id)
      expect(Object.keys(def!.targets).length).toBeGreaterThan(0)
    }
  )
})

describe('user-level default folders', () => {
  it('blender addons default to the per-user version folder; app-addons is the explicit alternative', () => {
    const app = fake('Blender 4.2')
    const user = resolveHostToolDir('blender', 'addons', app)!
    expect(user.toLowerCase()).toContain(join('blender', '4.2', 'scripts', 'addons'))
    expect(user.startsWith(app)).toBe(false)
    expect(resolveHostToolDir('blender', 'user-addons', app)).toBe(user)
    expect(resolveHostToolDir('blender', 'app-addons', app)!.startsWith(app)).toBe(true)
    // installs made into the app folder by earlier versions still count
    expect(hostToolDirs('blender', 'addons', app)).toEqual([user, resolveHostToolDir('blender', 'app-addons', app)])
  })

  it('blender uses major.minor even when the install folder says 4.2.1', () => {
    const dir = resolveHostToolDir('blender', 'addons', fake('blender-4.2.1-windows-x64'))!
    expect(dir).toContain('4.2')
    expect(dir).not.toContain('4.2.1')
  })

  it('blender addons need a version', () => {
    expect(hostTargetNeedsVersion('blender', 'addons')).toBe(true)
    expect(resolveHostToolDir('blender', 'addons')).toBeNull()
  })

  it('photoshop scripts install into the app Presets/Scripts folder on every platform (the only one File > Scripts reads)', () => {
    for (const v of ['2026', '2027']) {
      const app = fake(`Adobe Photoshop ${v}`)
      const scripts = resolveHostToolDir('photoshop', 'scripts', app)!
      expect(scripts).toBe(resolveHostToolDir('photoshop', 'app-scripts', app))
      expect(scripts.startsWith(app)).toBe(true)
      expect(scripts).toMatch(/Presets[\\/]Scripts$/)
      expect(hostToolDirs('photoshop', 'scripts', app)).toEqual([scripts])
    }
    // A per-user scripts target would install somewhere Photoshop never looks.
    expect(resolveHostToolDir('photoshop', 'user-scripts', fake('Adobe Photoshop 2027'))).toBeNull()
  })
  it('illustrator scripts stay in the app Presets folder (no per-user scripts folder exists)', () => {
    const app = fake('Adobe Illustrator 2025')
    expect(resolveHostToolDir('illustrator', 'scripts', app)!.startsWith(app)).toBe(true)
  })

  it('nuke tools install into the per-user .nuke folder', () => {
    expect(resolveHostToolDir('nuke', 'gizmos')).toMatch(/[\\\\/]\.nuke$/)
    expect(resolveHostToolDir('nuke', 'python')).toMatch(/[\\\\/]\.nuke$/)
  })

  it('cavalry scripts are per-user', () => {
    expect(resolveHostToolDir('cavalry', 'scripts')).toMatch(/Cavalry[\\/]Scripts$/)
  })
})

describe('hostVersionLabel', () => {
  it.each([
    [fake('Adobe After Effects 2024'), '2024'],
    [fake('Houdini 20.5.370'), '20.5.370'],
    [fake('Blender 4.2'), '4.2'],
    [undefined, ''],
    ['', ''],
  ])('%s -> %s', (p, v) => {
    expect(hostVersionLabel(p)).toBe(v)
  })

  it('prefers the install folder name over parent folders', () => {
    expect(hostVersionLabel(fake('2019 Tools/Adobe After Effects 2024'))).toBe('2024')
  })
})

describe('toolHostTarget (one resolver input for every manifest form)', () => {
  it('maps legacy toolTypes and host_tool to the same host+target', () => {
    expect(toolHostTarget({ toolType: 'cep_extension' })).toEqual({ hostId: 'aftereffects', target: 'cep' })
    expect(toolHostTarget({ toolType: 'host_tool', host: 'premiere', target: 'cep' })).toEqual({ hostId: 'premiere', target: 'cep' })
    expect(toolHostTarget({ toolType: 'jsx_script', isScriptUIPanel: true })).toEqual({ hostId: 'aftereffects', target: 'scriptui' })
    expect(toolHostTarget({ toolType: 'host_tool' })).toBeNull()
  })

  it('legacy types resolve to the same folders as before the refactor', () => {
    const ae = fake('Adobe After Effects 2024')
    const base = process.platform === 'win32' ? join(ae, 'Support Files') : ae
    expect(resolveHostToolDir('aftereffects', 'scripts', ae)).toBe(join(base, 'Scripts'))
    expect(resolveHostToolDir('aftereffects', 'scriptui', ae)).toBe(join(base, 'Scripts', 'ScriptUI Panels'))
    expect(resolveHostToolDir('aftereffects', 'presets', ae)).toBe(join(base, 'User Presets'))
    expect(resolveHostToolDir('aftereffects', 'plugins', ae)).toBe(join(base, 'Plug-ins'))
    expect(resolveHostToolDir('houdini', 'packages', fake('Houdini 20.5'))).toBe(join(fake('Houdini 20.5'), 'packages'))
  })
})

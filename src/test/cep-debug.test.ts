import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { cepDebugCommands, enableCepDebugMode, CSXS_VERSIONS } from '../main/hosts/cep'
import { getAdapter } from '../main/hosts/registry'

describe('CEP PlayerDebugMode', () => {
  it('covers CSXS 9-12', () => {
    expect([...CSXS_VERSIONS].sort()).toEqual(['10', '11', '12', '9'])
  })

  it('Windows: one registry write per CSXS version under HKCU', () => {
    const cmds = cepDebugCommands('win32')
    expect(cmds).toHaveLength(4)
    for (const v of CSXS_VERSIONS) {
      expect(cmds).toContainEqual({
        cmd: 'reg',
        args: ['add', `HKCU\\Software\\Adobe\\CSXS.${v}`, '/v', 'PlayerDebugMode', '/t', 'REG_SZ', '/d', '1', '/f'],
      })
    }
  })

  it('macOS: defaults write per CSXS version', () => {
    const cmds = cepDebugCommands('darwin')
    for (const v of CSXS_VERSIONS) {
      expect(cmds).toContainEqual({ cmd: 'defaults', args: ['write', `com.adobe.CSXS.${v}`, 'PlayerDebugMode', '1'] })
    }
  })

  it('does nothing on other platforms', () => {
    expect(cepDebugCommands('linux')).toEqual([])
  })

  it('keeps going when a command fails', async () => {
    const seen: string[] = []
    await enableCepDebugMode(
      async (c) => {
        seen.push(c.args.join(' '))
        throw new Error('denied')
      },
      'win32'
    )
    expect(seen).toHaveLength(4)
  })

  it('After Effects (cep_extension) and Premiere (premiere-cep) share the helper via postInstall', () => {
    for (const id of ['aftereffects', 'premiere']) {
      expect(getAdapter(id)!.postInstall).toBeTypeOf('function')
    }
    for (const id of ['aftereffects', 'premiere']) {
      expect(getAdapter(id)!.resolveTarget('cep', { version: '', installPath: '' })).toMatch(/CEP[\\/]extensions$/)
    }
    const aeSrc = readFileSync(join(__dirname, '../main/hosts/aftereffects.ts'), 'utf8')
    const prSrc = readFileSync(join(__dirname, '../main/hosts/premiere.ts'), 'utf8')
    expect(aeSrc).toContain('enableCepDebugMode')
    expect(prSrc).toContain('enableCepDebugMode')
  })

  it('the cep-extension install strategy no longer carries its own registry code', () => {
    const src = readFileSync(join(__dirname, '../main/services/install-strategies/cep-extension.ts'), 'utf8')
    expect(src).not.toMatch(/child_process|execSync|execFile|reg add/)
  })

  it('tool-installer runs the adapter postInstall for both install paths', () => {
    const src = readFileSync(join(__dirname, '../main/services/tool-installer.ts'), 'utf8')
    expect(src.match(/runHostPostInstall\(/g)?.length).toBeGreaterThanOrEqual(2)
  })
})

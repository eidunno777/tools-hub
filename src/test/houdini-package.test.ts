import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { installHoudiniPackage } from '../main/services/install-strategies/houdini-package'
import { linkMappings } from '../main/services/dev-link'
import type { ToolManifest } from '../shared/types'

let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

function setup(): { src: string; pkgs: string } {
  root = mkdtempSync(join(tmpdir(), 'hub-hou-'))
  const src = join(root, 'tool')
  mkdirSync(join(src, 'yma_painterly', 'otls'), { recursive: true })
  writeFileSync(join(src, 'YMA_Painterly.json'), '{"enable":true}')
  writeFileSync(join(src, 'yma_painterly', 'otls', 'a.hdalc'), 'x')
  writeFileSync(join(src, 'tool.manifest.json'), '{}')
  return { src, pkgs: join(root, 'packages') }
}

const base = { id: 'painterly', name: 'P', version: '1.0.0', toolType: 'houdini_package' } as ToolManifest

describe('houdini_package install', () => {
  it('default: wraps the folder and writes a package json', async () => {
    const { src, pkgs } = setup()
    await installHoudiniPackage({ ...base, installDetection: { method: 'file_exists', relativePath: 'painterly.json' } } as ToolManifest, src, pkgs)
    expect(existsSync(join(pkgs, 'painterly', 'YMA_Painterly.json'))).toBe(true)
    expect(existsSync(join(pkgs, 'painterly.json'))).toBe(true)
  })

  it('files[]: copies the contents straight into packages/ with no wrapper or generated json', async () => {
    const { src, pkgs } = setup()
    const tool = {
      ...base,
      installDetection: { method: 'file_exists', relativePath: 'YMA_Painterly.json' },
      files: [
        { source: 'YMA_Painterly.json', destination: 'YMA_Painterly.json' },
        { source: 'yma_painterly', destination: 'yma_painterly' },
      ],
    } as ToolManifest
    await installHoudiniPackage(tool, src, pkgs)
    expect(readdirSync(pkgs).sort()).toEqual(['YMA_Painterly.json', 'yma_painterly'])
    expect(existsSync(join(pkgs, 'yma_painterly', 'otls', 'a.hdalc'))).toBe(true)
  })

  it('files[]: dev-link maps each entry, not the whole folder', () => {
    const { src, pkgs } = setup()
    const tool = { ...base, files: [{ source: 'yma_painterly', destination: 'yma_painterly' }] } as ToolManifest
    expect(linkMappings(tool, src, pkgs)).toEqual([{ dest: join(pkgs, 'yma_painterly'), src: join(src, 'yma_painterly'), kind: 'dir' }])
  })
})

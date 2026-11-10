import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { formatPreview, previewScripts } from '../main/services/script-preview'
import { validateManifest } from '../main/services/catalog-scanner'
import type { ToolManifest } from '../shared/types'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hub-prev-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const osTool = (extra: Partial<ToolManifest> = {}): ToolManifest =>
  ({
    id: 'x',
    name: 'X',
    version: '1.0.0',
    toolType: 'os_tool',
    platformInstaller: { windows: { type: 'bat', path: 'install.bat' }, mac: { type: 'sh', path: 'install.sh' } },
    ...extra,
  }) as ToolManifest

describe('previewScripts', () => {
  it('shows the path and first lines of the platform installer', () => {
    writeFileSync(join(dir, 'install.sh'), '#!/bin/sh\necho hi\n')
    const [p] = previewScripts(osTool(), dir, 'darwin')
    expect(p.path).toBe('install.sh')
    expect(p.excerpt).toContain('echo hi')
    expect(formatPreview([p])).toContain('Installer: install.sh')
  })

  it('caps long scripts and long lines', () => {
    writeFileSync(join(dir, 'install.bat'), Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n'))
    const [p] = previewScripts(osTool(), dir, 'win32')
    expect(p.excerpt.split('\n').length).toBeLessThanOrEqual(16)
    expect(p.excerpt.endsWith('…')).toBe(true)

    writeFileSync(join(dir, 'install.bat'), 'x'.repeat(500))
    expect(previewScripts(osTool(), dir, 'win32')[0].excerpt.length).toBeLessThan(200)
  })

  it('does not print binaries', () => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'install.sh'), Buffer.from([0x7f, 0x45, 0, 0x4c]))
    expect(previewScripts(osTool(), dir, 'darwin')[0].excerpt).toContain('binary')
    const exe = osTool({ platformInstaller: { windows: { type: 'exe', path: 'setup.exe' } } })
    writeFileSync(join(dir, 'setup.exe'), 'MZ')
    expect(previewScripts(exe, dir, 'win32')[0].excerpt).toContain('binary')
  })

  it('lists bundle scripts and tolerates missing or archived sources', () => {
    const bundle = osTool({
      toolType: 'bundle',
      platformInstaller: undefined,
      postInstall: { mac: 'scripts/post.sh' },
      preUninstall: { mac: 'scripts/pre.sh' },
    })
    const out = previewScripts(bundle, null, 'darwin')
    expect(out.map((p) => p.label)).toEqual(['After install', 'Before uninstall'])
    expect(out[0].excerpt).toContain('not available')
    expect(previewScripts(bundle, dir, 'win32')).toEqual([])
  })

  it('formats an empty list', () => {
    expect(formatPreview([])).toContain('No script paths')
  })
})

describe('manifest sha256', () => {
  const base = {
    id: 'a-tool',
    name: 'A Tool',
    description: 'd',
    category: 'os',
    toolType: 'os_tool',
    version: '1.0.0',
    author: 'me',
    downloadUrl: 'https://example.com/a.zip',
    icon: '🔧',
    installDetection: { method: 'file_exists', relativePath: 'a.txt' },
  }

  it('accepts a 64-char hex digest and rejects anything else', () => {
    expect(validateManifest({ ...base, sha256: 'a'.repeat(64) })).toEqual([])
    expect(validateManifest({ ...base, sha256: 'nope' }).length).toBeGreaterThan(0)
  })
})

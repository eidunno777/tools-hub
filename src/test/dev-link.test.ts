import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { applyLinks, clearLinks, isLink, isLinkStub, linkMappings, loaderStub, readStubTarget, removeLinkIfPresent } from '../main/services/dev-link'
import type { ToolManifest } from '../shared/types'

let root: string
let toolDir: string
let hostDir: string

function tool(extra: Partial<ToolManifest>): ToolManifest {
  return { id: 'my-tool', name: 'My Tool', version: '1.0.0', toolType: 'cep_extension', ...extra } as ToolManifest
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-link-'))
  toolDir = join(root, 'workspace', 'My Tool')
  hostDir = join(root, 'host')
  mkdirSync(toolDir, { recursive: true })
  mkdirSync(hostDir, { recursive: true })
  writeFileSync(join(toolDir, 'main.jsx'), 'v1')
  writeFileSync(join(toolDir, 'index.html'), '<html>')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('linkMappings', () => {
  it('maps folder-based tools to <installDir>/<folderName|id>', () => {
    const m = linkMappings(tool({ toolType: 'c4d_plugin' }), toolDir, hostDir)
    expect(m).toEqual([{ dest: join(hostDir, 'my-tool'), src: toolDir, kind: 'dir' }])
    const named = linkMappings(tool({ toolType: 'cep_extension', folderName: 'Custom' }), toolDir, hostDir)
    expect(named[0].dest).toBe(join(hostDir, 'Custom'))
  })

  it('maps single-file scripts via fileName and via files[]', () => {
    const single = linkMappings(tool({ toolType: 'jsx_script', fileName: 'main.jsx' }), toolDir, hostDir)
    expect(single).toEqual([{ dest: join(hostDir, 'main.jsx'), src: join(toolDir, 'main.jsx'), kind: 'file' }])

    const multi = linkMappings(
      tool({ toolType: 'jsx_script', files: [{ source: 'main.jsx', destination: 'Renamed.jsx' }] }),
      toolDir,
      hostDir
    )
    expect(multi[0].dest).toBe(join(hostDir, 'Renamed.jsx'))
  })

  it('skips missing sources and unlinkable types', () => {
    expect(linkMappings(tool({ toolType: 'jsx_script', fileName: 'gone.jsx' }), toolDir, hostDir)).toEqual([])
    expect(linkMappings(tool({ toolType: 'os_tool' }), toolDir, hostDir)).toEqual([])
    expect(linkMappings(tool({ toolType: 'ae_template' }), toolDir, hostDir)).toEqual([])
    expect(linkMappings(tool({ toolType: 'cep_extension' }), toolDir, '')).toEqual([])
  })

  it('host_tool: whole folder, fileName, or files[]', () => {
    expect(linkMappings(tool({ toolType: 'host_tool' }), toolDir, hostDir)[0]).toMatchObject({ kind: 'dir', src: toolDir })
    expect(linkMappings(tool({ toolType: 'host_tool', fileName: 'main.jsx' }), toolDir, hostDir)[0].kind).toBe('file')
  })
})

describe('applyLinks (directories)', () => {
  it('replaces an installed copy with a live link; edits show up and source survives removal', () => {
    const maps = linkMappings(tool({ toolType: 'cep_extension' }), toolDir, hostDir)
    cpSync(toolDir, maps[0].dest, { recursive: true }) // what the strategy does

    const res = applyLinks(maps)
    expect(res.linked).toBe(true)
    expect(isLink(maps[0].dest)).toBe(true)
    expect(existsSync(`${maps[0].dest}.hub-bak-${process.pid}`)).toBe(false)

    writeFileSync(join(toolDir, 'main.jsx'), 'v2')
    expect(readFileSync(join(maps[0].dest, 'main.jsx'), 'utf-8')).toBe('v2')

    expect(removeLinkIfPresent(maps[0].dest)).toBe(true)
    expect(existsSync(maps[0].dest)).toBe(false)
    expect(readFileSync(join(toolDir, 'main.jsx'), 'utf-8')).toBe('v2')
  })

  it('works when nothing was installed yet', () => {
    const maps = linkMappings(tool({ toolType: 'c4d_plugin' }), toolDir, hostDir)
    expect(applyLinks(maps).linked).toBe(true)
    expect(isLink(maps[0].dest)).toBe(true)
  })

  it('clearLinks removes links but leaves real copies alone', () => {
    const maps = linkMappings(tool({ toolType: 'c4d_plugin' }), toolDir, hostDir)
    applyLinks(maps)
    clearLinks(maps)
    expect(existsSync(maps[0].dest)).toBe(false)
    expect(existsSync(join(toolDir, 'main.jsx'))).toBe(true)

    cpSync(toolDir, maps[0].dest, { recursive: true })
    clearLinks(maps)
    expect(lstatSync(maps[0].dest).isDirectory()).toBe(true)
  })

  it('falls back with a note and keeps the copy when linking fails', () => {
    const maps = [{ dest: join(hostDir, 'x'), src: join(root, 'does-not-exist'), kind: 'dir' as const }]
    mkdirSync(maps[0].dest)
    writeFileSync(join(maps[0].dest, 'keep.txt'), 'k')
    const res = applyLinks(maps)
    expect(res.linked).toBe(false)
    expect(res.note).toBeTruthy()
    expect(readFileSync(join(maps[0].dest, 'keep.txt'), 'utf-8')).toBe('k')
  })

  it('reports nothing linked for tool types without mappings', () => {
    expect(applyLinks([]).linked).toBe(false)
  })
})

describe('applyLinks (single files)', () => {
  it('links a file, or leaves the copy with a note when the OS refuses', () => {
    const maps = linkMappings(tool({ toolType: 'jsx_script', fileName: 'main.jsx' }), toolDir, hostDir)
    cpSync(maps[0].src, maps[0].dest)
    const res = applyLinks(maps)
    if (res.linked) {
      writeFileSync(maps[0].src, 'v3')
      expect(readFileSync(maps[0].dest, 'utf-8')).toBe('v3')
    } else {
      expect(res.note).toBeTruthy()
      expect(readFileSync(maps[0].dest, 'utf-8')).toBe('v1') // copy preserved
    }
  })
})

describe('loader stubs (Windows without Developer Mode)', () => {
  const denied = (() => {
    throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
  }) as unknown as typeof import('fs').symlinkSync

  it('generates a stub per file type, and none for unknown types', () => {
    const jsx = loaderStub('C:\\ws\\Tool\\main.jsx')!
    expect(jsx.split('\n')[0]).toBe('// hub-dev-link: C:\\ws\\Tool\\main.jsx')
    expect(jsx).toContain('$.evalFile(File("C:/ws/Tool/main.jsx"));')

    const js = loaderStub('C:\\ws\\Tool\\main.js')!
    expect(js).toContain('api.load("C:/ws/Tool/main.js");')

    const pyPath = join(toolDir, 'addon.py')
    writeFileSync(pyPath, 'bl_info = {\n    "name": "X",\n    "blender": (4, 2, 0),\n}\n\ndef register():\n    pass\n')
    const py = loaderStub(pyPath)!
    expect(py.startsWith('# hub-dev-link: ')).toBe(true)
    expect(py).toContain('bl_info = {')
    expect(py).toContain('runpy.run_path(')
    expect(py).toContain('run_name=__name__')

    expect(loaderStub('C:\\ws\\x.ffx')).toBeNull()
  })

  it('escapes quotes in paths so the stub stays valid code', () => {
    expect(loaderStub('C:\\ws\\a "b"\\main.jsx')).toContain('File("C:/ws/a \\"b\\"/main.jsx")')
  })

  it('recognises only its own stubs', () => {
    const stubPath = join(hostDir, 'main.jsx')
    writeFileSync(stubPath, loaderStub(join(toolDir, 'main.jsx'))!)
    expect(isLinkStub(stubPath)).toBe(true)
    expect(readStubTarget(stubPath)).toBe(join(toolDir, 'main.jsx'))

    const real = join(hostDir, 'real.jsx')
    writeFileSync(real, '// my script\nalert(1)\n')
    expect(isLinkStub(real)).toBe(false)
    writeFileSync(real, '// notes about hub-dev-link: something\n')
    expect(isLinkStub(real)).toBe(false)
    expect(isLinkStub(join(hostDir, 'missing.jsx'))).toBe(false)
  })

  it('applyLinks writes a stub over the installed copy when file symlinks fail on win32', () => {
    const maps = linkMappings(tool({ toolType: 'jsx_script', fileName: 'main.jsx' }), toolDir, hostDir)
    cpSync(maps[0].src, maps[0].dest)
    const res = applyLinks(maps, { platform: 'win32', symlink: denied })
    expect(res.linked).toBe(true)
    expect(res.stubs).toEqual([maps[0].dest])
    expect(isLink(maps[0].dest)).toBe(false)
    expect(isLinkStub(maps[0].dest)).toBe(true)
    expect(readFileSync(maps[0].src, 'utf-8')).toBe('v1')
    expect(existsSync(`${maps[0].dest}.hub-bak-${process.pid}`)).toBe(false)
  })

  it('re-applying over an existing stub works, and clearLinks / removeLinkIfPresent delete only the stub', () => {
    const maps = linkMappings(tool({ toolType: 'jsx_script', fileName: 'main.jsx' }), toolDir, hostDir)
    expect(applyLinks(maps, { platform: 'win32', symlink: denied }).linked).toBe(true)
    expect(applyLinks(maps, { platform: 'win32', symlink: denied }).linked).toBe(true)
    clearLinks(maps)
    expect(existsSync(maps[0].dest)).toBe(false)
    expect(readFileSync(maps[0].src, 'utf-8')).toBe('v1')

    writeFileSync(maps[0].dest, '// user script\n')
    expect(removeLinkIfPresent(maps[0].dest)).toBe(false)
    expect(existsSync(maps[0].dest)).toBe(true)
  })

  it('keeps the copy (with a note) for file types without a loader, and on other platforms', () => {
    const maps = [{ dest: join(hostDir, 'p.ffx'), src: join(toolDir, 'p.ffx'), kind: 'file' as const }]
    writeFileSync(maps[0].src, 'bin')
    writeFileSync(maps[0].dest, 'bin')
    const res = applyLinks(maps, { platform: 'win32', symlink: denied })
    expect(res.linked).toBe(false)
    expect(res.note).toBeTruthy()
    expect(readFileSync(maps[0].dest, 'utf-8')).toBe('bin')

    const jsx = linkMappings(tool({ toolType: 'jsx_script', fileName: 'main.jsx' }), toolDir, hostDir)
    cpSync(jsx[0].src, jsx[0].dest)
    const mac = applyLinks(jsx, { platform: 'darwin', symlink: denied })
    expect(mac.linked).toBe(false)
    expect(isLinkStub(jsx[0].dest)).toBe(false)
    expect(readFileSync(jsx[0].dest, 'utf-8')).toBe('v1')
  })

  it('directories never get stubs', () => {
    const maps = linkMappings(tool({ toolType: 'c4d_plugin' }), toolDir, hostDir)
    cpSync(toolDir, maps[0].dest, { recursive: true })
    expect(applyLinks(maps, { platform: 'win32', symlink: denied }).linked).toBe(false)
    expect(lstatSync(maps[0].dest).isDirectory()).toBe(true)
  })
})

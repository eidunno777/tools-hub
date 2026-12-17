import { describe, it, expect } from 'vitest'
import { inferTool, repairManifest, invalidKeysFromErrors, sniffVersion } from '../main/services/tool-inferrer'
import { TOOL_KINDS, buildStarterFiles, buildManifestForKind } from '../shared/tool-kinds'
import { validateManifest } from '../main/services/catalog-scanner'

function infer(name: string, files: Record<string, string>, extra: Partial<Parameters<typeof inferTool>[0]> = {}) {
  return inferTool({
    name,
    files: Object.keys(files).sort(),
    read: (rel) => files[rel] ?? null,
    author: 'Tester',
    ...extra,
  })
}

describe('inferTool: detection per host', () => {
  const cases: Array<[string, Record<string, string>, string]> = [
    ['AE script', { 'run.jsx': 'app.beginUndoGroup("x"); var c = app.project.activeItem;' }, 'ae-script'],
    ['AE panel', { 'p.jsx': '(function(thisObj){ var w = thisObj instanceof Panel ? thisObj : new Window("palette"); app.project; })(this)' }, 'ae-panel'],
    ['Photoshop script', { 'x.jsx': '#target photoshop\napp.activeDocument.close()' }, 'photoshop-script'],
    ['Illustrator script', { 'x.jsx': '#target illustrator\nvar p = app.activeDocument.pathItems' }, 'illustrator-script'],
    ['AE CEP', { 'CSXS/manifest.xml': '<Host Name="AEFT" Version="[18,99]"/>', 'index.html': '' }, 'ae-cep'],
    ['Premiere CEP', { 'CSXS/manifest.xml': '<Host Name="PPRO" Version="[18,99]"/>', 'index.html': '' }, 'premiere-cep'],
    ['AE preset', { 'glow.ffx': '' }, 'ae-preset'],
    ['AE template', { 'lower.mogrt': '' }, 'ae-template'],
    ['AE project', { 'proj.aep': '' }, 'ae-template'],
    ['C4D plugin', { 'thing.pyp': 'import c4d' }, 'c4d-plugin'],
    ['C4D script', { 'thing.py': 'import c4d\nfrom c4d import gui' }, 'c4d-script'],
    ['Houdini package', { 'pkg.json': JSON.stringify({ hpath: '$HOME/x' }) }, 'houdini-package'],
    ['Houdini hda', { 'asset.hda': '' }, 'houdini-package'],
    ['Blender add-on', { 'addon.py': 'bl_info = {"name": "X", "version": (1, 4, 2)}\nimport bpy' }, 'blender-addon'],
    ['Unreal plugin', { 'MyPlug.uplugin': '{"VersionName": "2.1"}' }, 'unreal-plugin'],
    ['Unreal python', { 'tool.py': 'import unreal\nunreal.log("x")' }, 'unreal-python'],
    ['Unity package', { 'x.unitypackage': '' }, 'unity-package'],
    ['TouchDesigner', { 'x.tox': '' }, 'touchdesigner-palette'],
    ['PS actions', { 'x.atn': '' }, 'photoshop-actions'],
    ['PS brushes', { 'x.abr': '' }, 'photoshop-brushes'],
    ['PS patterns', { 'x.pat': '' }, 'photoshop-patterns'],
    ['Figma plugin', { 'manifest.json': JSON.stringify({ name: 'x', editorType: ['figma'], main: 'code.js' }), 'code.js': '' }, 'figma-plugin'],
    ['ZBrush', { 'x.txt': '[RoutineDef, Run,\n[Note,"hi"]\n]' }, 'zbrush-script'],
    ['Cavalry', { 'x.js': 'const id = api.create("rectangle", "r");' }, 'cavalry-script'],
    ['OS scripts', { 'go.sh': '#!/bin/sh' }, 'os-installer'],
  ]

  for (const [label, files, kindKey] of cases) {
    it(`detects ${label}`, () => {
      const r = infer('My Tool', files)
      expect(r.kindKey).toBe(kindKey)
      expect(r.reasons.length).toBeGreaterThan(0)
    })
  }

  it('gives high confidence for specific evidence and low for shell-only', () => {
    expect(infer('x', { 'a.ffx': '' }).confidence).toBe('high')
    const os = infer('x', { 'go.sh': '#!/bin/sh' })
    expect(os.confidence).toBe('low')
  })

  it('marks an unhinted .jsx as ambiguous', () => {
    const r = infer('x', { 'a.jsx': 'alert("hi")' })
    expect(r.confidence).toBe('low')
    expect(r.needsHostChoice).toBe(true)
  })

  it('returns needsHostChoice for a bare .py', () => {
    const r = infer('x', { 'a.py': 'print(1)' })
    expect(r.needsHostChoice).toBe(true)
    expect(r.kindKey).toBeUndefined()
  })

  it('honours a forced kind', () => {
    const r = infer('x', { 'a.py': 'print(1)' }, { forceKindKey: 'blender-addon' })
    expect(r.kindKey).toBe('blender-addon')
    expect(r.needsHostChoice).toBe(false)
    expect(r.manifest.host).toBe('blender')
  })
})

describe('inferTool: manifest fields', () => {
  it('derives id/name from the folder name and fixes file paths', () => {
    const r = infer('Cool Glow', { 'weird name.jsx': 'app.project' })
    expect(r.manifest.id).toBe('cool-glow')
    expect(r.manifest.name).toBe('Cool Glow')
    expect(r.manifest.fileName).toBe('weird name.jsx')
    expect(r.manifest.installDetection?.relativePath).toBe('weird name.jsx')
  })

  it('makes the id unique', () => {
    const r = infer('Cool Glow', { 'a.jsx': 'app.project' }, { existingIds: new Set(['cool-glow', 'cool-glow-2']) })
    expect(r.manifest.id).toBe('cool-glow-3')
  })

  it('reads the version from code', () => {
    const r = infer('x', { 'a.py': 'bl_info = {"version": (1, 4, 2), "description": "Makes cubes"}\nimport bpy' })
    expect(r.manifest.version).toBe('1.4.2')
    expect(r.manifest.description).toBe('Makes cubes')
    expect(sniffVersion('// @version 2.0')).toBe('2.0.0')
    expect(sniffVersion('nothing')).toBeUndefined()
  })

  it('uses the .uplugin name as folderName', () => {
    const r = infer('x', { 'Cool.uplugin': '{}' })
    expect(r.manifest.folderName).toBe('Cool')
    expect(r.manifest.installDetection?.relativePath).toBe('Cool/Cool.uplugin')
  })

  it('produces schema-valid manifests (full set of required fields)', () => {
    const r = infer('Cool Glow', { 'a.jsx': 'app.project' })
    expect(validateManifest(r.manifest)).toEqual([])
  })
})

describe('inferTool: packageAll', () => {
  const AE = 'app.beginUndoGroup("x")'

  it('ships every script of the kind through files, dropping the single fileName', () => {
    const r = infer('Studio Pack', { 'a.jsx': AE, 'b.jsx': AE, 'lib/c.jsx': AE }, { packageAll: true })
    expect(r.kindKey).toBe('ae-script')
    expect(r.manifest.files).toEqual([
      { source: 'a.jsx', destination: 'a.jsx' },
      { source: 'b.jsx', destination: 'b.jsx' },
      { source: 'lib/c.jsx', destination: 'lib/c.jsx' },
    ])
    expect(r.manifest.fileName).toBeUndefined()
    expect(r.manifest.installDetection?.relativePath).toBe('a.jsx')
    expect(validateManifest(r.manifest)).toEqual([])
  })

  it('stays a single-file tool with one script, or without the flag', () => {
    expect(infer('x', { 'a.jsx': AE }, { packageAll: true }).manifest.files).toBeUndefined()
    const r = infer('x', { 'a.jsx': AE, 'b.jsx': AE })
    expect(r.manifest.files).toBeUndefined()
    expect(r.manifest.fileName).toBe('a.jsx')
  })

  it('leaves scripts of another app out and says so', () => {
    const r = infer('x', { 'a.jsx': AE, 'b.jsx': AE, 'ps.jsx': '#target photoshop' }, { packageAll: true })
    expect(r.manifest.files?.map((f) => f.source)).toEqual(['a.jsx', 'b.jsx'])
    expect(r.reasons.some((x) => /left out/.test(x))).toBe(true)
  })

  it('packages Blender add-ons and honours a forced kind', () => {
    const bl = 'bl_info = {"name": "X"}\nimport bpy'
    const r = infer('x', { 'one.py': bl, 'two.py': bl }, { packageAll: true })
    expect(r.kindKey).toBe('blender-addon')
    expect(r.manifest.files).toHaveLength(2)
    const forced = infer('x', { 'one.py': 'print(1)', 'two.py': 'print(2)' }, { packageAll: true, forceKindKey: 'blender-addon' })
    expect(forced.manifest.files).toHaveLength(2)
  })

  it('does nothing for folder kinds', () => {
    const r = infer('x', { 'a.py': 'import c4d', 'b.py': 'import c4d' }, { packageAll: true })
    expect(r.kindKey).toBe('c4d-script')
    expect(r.manifest.files).toBeUndefined()
  })
})

describe('starter round-trip', () => {
  const spec = { id: 'round-trip', name: 'Round Trip', description: 'x', author: 'T' }
  for (const kind of TOOL_KINDS) {
    // Binary-asset kinds and README-only starters have nothing to sniff.
    if (kind.binary || ['figma-plugin', 'houdini-package'].includes(kind.key)) continue
    it(`recognises its own ${kind.key} starter`, () => {
      const files: Record<string, string> = {}
      for (const f of buildStarterFiles(kind, spec)) files[f.path] = f.content
      files['tool.manifest.json'] = JSON.stringify(buildManifestForKind(kind, spec))
      delete files['tool.manifest.json']
      const r = infer('Round Trip', files)
      expect(r.kindKey).toBe(kind.key)
    })
  }
})

describe('repairManifest', () => {
  it('fills only missing or invalid fields and never rewrites id', () => {
    const inferred = infer('Cool Glow', { 'a.jsx': 'app.project' })
    const existing = { id: 'keep-me', name: 'Keep', toolType: 'bogus', version: '3.0.0' }
    const { manifest, changed } = repairManifest(existing, inferred, ['toolType'])
    expect(manifest.id).toBe('keep-me')
    expect(manifest.version).toBe('3.0.0')
    expect(manifest.toolType).toBe('jsx_script')
    expect(changed).toContain('toolType')
    expect(changed).toContain('icon')
  })

  it('extracts invalid keys from schema errors', () => {
    expect(invalidKeysFromErrors(['.toolType should be equal to one of the allowed values', "/ should have required property 'icon'"]).sort()).toEqual(
      ['icon', 'toolType']
    )
  })
})

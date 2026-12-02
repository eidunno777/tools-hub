import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { TOOL_KINDS, buildManifestForKind, getHostKnowledge, listKindHosts } from '../shared/tool-kinds'
import { buildAgentsMd, buildHostNotes, buildChatPrompt, buildHostPrompt, buildEditPrompt, buildSkillMd, buildSpecMarkdown, selectInlineFiles } from '../shared/ai-spec'
import { ensureWorkspace, GENERATED_MARKER } from '../main/services/workspace-files'
import { findSchemaPath, validateManifest } from '../main/services/catalog-scanner'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hub-ws-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const example = { id: 'example-tool', name: 'Example Tool', description: 'x', author: 'T' }

describe('kind table is the single source of truth', () => {
  it('every kind produces a schema-valid manifest', () => {
    for (const kind of TOOL_KINDS) {
      const errors = validateManifest(buildManifestForKind(kind, example))
      expect(errors, kind.key).toEqual([])
    }
  })

  it('every kind appears in the spec, AGENTS.md and the generic chat prompt', () => {
    const spec = buildSpecMarkdown()
    const agents = buildAgentsMd()
    const prompt = buildChatPrompt()
    for (const kind of TOOL_KINDS) {
      expect(spec).toContain(`\`${kind.key}\``)
      expect(agents).toContain(`\`${kind.key}\``)
      expect(prompt).toContain(`\`${kind.key}\``)
    }
  })

  it('a host-specific chat prompt contains only that kind example', () => {
    const p = buildChatPrompt({ kindKey: 'blender-addon', toolName: 'Cube Maker' })
    expect(p).toContain('Cube Maker')
    expect(p).toContain('"target": "addons"')
    expect(p).not.toContain('Available kinds')
  })

  it('the host prompt names the app and the MCP tools', () => {
    const p = buildHostPrompt({ appName: 'Ableton Live' })
    expect(p).toContain('"Ableton Live"')
    expect(p).toContain('`create_host`')
    expect(buildHostPrompt()).toContain('<the app I use')
  })

  it('built-in hosts and kinds carry notes and doc links', () => {
    for (const kind of TOOL_KINDS) {
      expect(kind.notes, kind.key).toBeTruthy()
      for (const url of kind.docs ?? []) expect(url, kind.key).toMatch(/^https?:\/\//)
    }
    for (const host of listKindHosts().filter((h) => h.id !== 'os')) {
      const k = getHostKnowledge(host.id)
      expect(k?.notes, host.id).toBeTruthy()
      expect(k?.docs.length, host.id).toBeGreaterThan(0)
      for (const url of k?.docs ?? []) expect(url, host.id).toMatch(/^https?:\/\//)
    }
    expect(getHostKnowledge('aftereffects')?.notes).toContain('ES3')
    expect(getHostKnowledge('no-such-host')).toBeUndefined()
  })

  it('surfaces host notes in the spec, AGENTS.md and host-scoped chat prompts', () => {
    const ae = getHostKnowledge('aftereffects')!
    expect(buildSpecMarkdown()).toContain(ae.notes)
    expect(buildAgentsMd()).toContain(ae.docs[0])
    const scoped = buildChatPrompt({ kindKey: 'blender-addon', toolName: 'Cube Maker' })
    expect(scoped).toContain(getHostKnowledge('blender')!.notes)
    expect(scoped).not.toContain(ae.notes)
    expect(buildHostNotes(['houdini'])).toContain(getHostKnowledge('houdini')!.notes)
    expect(buildHostNotes(['no-such-host'])).toBe('')
  })

  it('mentions the editing, linting and undo tools', () => {
    const spec = buildSpecMarkdown()
    for (const name of ['patches', 'revert_tool', 'read_file', 'get_install_status', 'test_tool']) expect(spec).toContain(name)
  })

  it('docs/AI-TOOL-SPEC.md is in sync (run `npm run build-ai-docs`)', () => {
    const file = resolve(__dirname, '../../docs/AI-TOOL-SPEC.md')
    expect(existsSync(file)).toBe(true)
    const doc = readFileSync(file, 'utf-8').replace(/\r\n/g, '\n')
    expect(doc).toContain(buildSpecMarkdown())
    expect(doc).toContain(buildChatPrompt())
  })
})

describe('ensureWorkspace', () => {
  it('writes AGENTS.md, CLAUDE.md, both skills, the schema and an example per kind', () => {
    ensureWorkspace(dir, { schemaPath: findSchemaPath() })
    for (const f of [
      'AGENTS.md',
      'CLAUDE.md',
      '.cursor/skills/new-hub-tool/SKILL.md',
      '.claude/skills/new-hub-tool/SKILL.md',
      'tool.manifest.schema.json',
    ]) {
      expect(existsSync(join(dir, f)), f).toBe(true)
    }
    for (const kind of TOOL_KINDS) {
      expect(existsSync(join(dir, '_examples', kind.key, 'tool.manifest.json')), kind.key).toBe(true)
    }
  })

  it('keeps skill frontmatter at the very top', () => {
    ensureWorkspace(dir)
    const skill = readFileSync(join(dir, '.cursor/skills/new-hub-tool/SKILL.md'), 'utf-8')
    expect(skill.startsWith('---\nname: new-hub-tool')).toBe(true)
    expect(skill).toContain(GENERATED_MARKER)
    expect(buildSkillMd()).toContain('new-hub-tool')
  })

  it('is idempotent and never overwrites a user-edited doc', () => {
    ensureWorkspace(dir)
    expect(ensureWorkspace(dir).written).toEqual([])
    writeFileSync(join(dir, 'AGENTS.md'), '# my own rules\n')
    ensureWorkspace(dir)
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf-8')).toBe('# my own rules\n')
  })

  it('refreshes generated docs when the spec changes', () => {
    ensureWorkspace(dir)
    writeFileSync(join(dir, 'AGENTS.md'), `${GENERATED_MARKER}\nstale\n`)
    expect(ensureWorkspace(dir).written).toContain('AGENTS.md')
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf-8')).toContain('Tool kinds')
  })
})

describe('buildEditPrompt', () => {
  const base = {
    toolName: 'Trim To Comp',
    toolId: 'trim-to-comp',
    version: '1.2.0',
    hostLabel: 'After Effects',
    kindLabel: 'Script',
    toolDir: 'C:\\ws\\Trim To Comp',
    request: 'make it trim all layers',
  }
  const manifest = { path: 'tool.manifest.json', size: 20, text: '{"id":"trim-to-comp"}' }
  const script = { path: 'trim-to-comp.jsx', size: 30, text: 'app.beginUndoGroup("x");\n' }

  it('names the tool, request, id and version, and lists the delivery options', () => {
    const p = buildEditPrompt({ ...base, files: [manifest, script] })
    expect(p).toContain('Trim To Comp (id: trim-to-comp)')
    expect(p).toContain('After Effects (Script)')
    expect(p).toContain('make it trim all layers')
    expect(p).toContain('version `1.2.0`')
    expect(p).toContain('`get_tool`')
    expect(p).toContain('`update_tool`')
    expect(p).toContain('trim-to-comp.jsx')
    expect(p).toContain('app.beginUndoGroup("x");')
  })

  it('uses a placeholder for an empty request', () => {
    expect(buildEditPrompt({ ...base, request: '  ', files: [manifest] })).toContain('<describe the change here>')
  })

  it('skips binary and oversized files and says so, but still lists them', () => {
    const p = buildEditPrompt({
      ...base,
      inlineCap: 100,
      files: [manifest, script, { path: 'icon.png', size: 5000 }, { path: 'big.jsx', size: 500, text: 'BIGBODY' }],
    })
    expect(p).toContain('`icon.png` binary or unreadable')
    expect(p).toContain('`big.jsx` over the size limit')
    expect(p).toContain('- `big.jsx`')
    expect(p).not.toContain('BIGBODY')
  })

  it('uses a longer fence when the file contains backtick fences', () => {
    const md = { path: 'README.md', size: 20, text: 'before\n```js\ncode\n```\n' }
    const p = buildEditPrompt({ ...base, files: [md] })
    expect(p).toContain('````\nbefore')
  })
})

describe('selectInlineFiles', () => {
  it('keeps order, and a small file still fits after a large one is skipped', () => {
    const sel = selectInlineFiles(
      [
        { path: 'a', size: 60, text: 'a' },
        { path: 'b', size: 60, text: 'b' },
        { path: 'c', size: 30, text: 'c' },
        { path: 'd', size: 10 },
      ],
      100
    )
    expect(sel.inlined.map((f) => f.path)).toEqual(['a', 'c'])
    expect(sel.skipped).toEqual([
      { path: 'b', reason: 'over the size limit' },
      { path: 'd', reason: 'binary or unreadable' },
    ])
  })
})
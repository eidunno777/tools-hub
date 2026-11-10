import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { TOOL_KINDS, buildManifestForKind } from '../shared/tool-kinds'
import { buildAgentsMd, buildChatPrompt, buildSkillMd, buildSpecMarkdown } from '../shared/ai-spec'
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

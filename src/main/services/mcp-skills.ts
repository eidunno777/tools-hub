import { existsSync, mkdirSync, readFileSync, rmSync, rmdirSync, readdirSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { buildSkillMd } from '../../shared/ai-spec'
import { GENERATED_MARKER, withMarker } from './workspace-files'
import type { McpClientId } from '../../shared/authoring-types'

/**
 * User-level `new-hub-tool` skill, installed together with the MCP connection so the AI can build
 * tools from any chat or folder, not only when it is opened inside the workspace.
 *
 * Claude Desktop has no skills folder (chat skills are uploaded in its settings), so it relies on
 * the MCP server's built-in instructions and is not listed here.
 */
export const SKILL_NAME = 'new-hub-tool'

const SKILL_ROOT: Partial<Record<McpClientId, string[]>> = {
  cursor: ['.cursor', 'skills'],
  'claude-code': ['.claude', 'skills'],
  codex: ['.codex', 'skills'],
}

export function skillFile(id: McpClientId, home: string): string | null {
  const root = SKILL_ROOT[id]
  return root ? join(home, ...root, SKILL_NAME, 'SKILL.md') : null
}

export type SkillState = 'installed' | 'missing' | 'custom' | 'unsupported'

export function skillState(id: McpClientId, home: string): SkillState {
  const file = skillFile(id, home)
  if (!file) return 'unsupported'
  if (!existsSync(file)) return 'missing'
  const text = readFileSync(file, 'utf-8')
  return text.includes(GENERATED_MARKER) ? 'installed' : 'custom'
}

/** Create or refresh our skill. Never overwrites a skill the user has taken over (marker removed). */
export function installSkill(id: McpClientId, home: string): SkillState {
  const file = skillFile(id, home)
  if (!file) return 'unsupported'
  if (skillState(id, home) === 'custom') return 'custom'
  const content = withMarker(buildSkillMd())
  if (!existsSync(file) || readFileSync(file, 'utf-8') !== content) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  return 'installed'
}

/** Remove our skill (only if it is still the generated one) and its folder if that leaves it empty. */
export function removeSkill(id: McpClientId, home: string): void {
  const file = skillFile(id, home)
  if (!file || skillState(id, home) !== 'installed') return
  rmSync(file, { force: true })
  const dir = dirname(file)
  try {
    if (readdirSync(dir).length === 0) rmdirSync(dir)
  } catch {
    /* leave it */
  }
}

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { mkdir, readFile, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { allKinds, buildManifestForKind, buildStarterFiles } from '../../shared/tool-kinds'
import { CLAUDE_MD, buildAgentsMd, buildSkillMd } from '../../shared/ai-spec'

/**
 * Makes a workspace folder self-describing for AI assistants: AGENTS.md,
 * CLAUDE.md, Agent Skills, a schema copy and one starter example per kind.
 * Generated from src/shared/ai-spec.ts so it never drifts from what the hub accepts.
 *
 * Pure Node (no electron) so the MCP server can reuse it.
 */

export const GENERATED_MARKER = '<!-- tools-hub:generated - delete this line to keep your own edits -->'

function readIfExists(p: string): string | null {
  try {
    return existsSync(p) ? readFileSync(p, 'utf-8') : null
  } catch {
    return null
  }
}

function writeIfChanged(p: string, content: string): boolean {
  if (readIfExists(p) === content) return false
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, content)
  return true
}

/** Markdown docs: create if missing; refresh only while our marker is still present. */
function writeDoc(p: string, content: string): boolean {
  const existing = readIfExists(p)
  if (existing !== null && !existing.includes(GENERATED_MARKER)) return false
  return writeIfChanged(p, content)
}

export function withMarker(markdown: string): string {
  // Keep YAML frontmatter first (skills require it at the very top).
  if (markdown.startsWith('---\n')) {
    const end = markdown.indexOf('\n---\n', 4)
    if (end !== -1) {
      const head = markdown.slice(0, end + 5)
      return `${head}${GENERATED_MARKER}\n${markdown.slice(end + 5)}`
    }
  }
  return `${GENERATED_MARKER}\n${markdown}`
}

export interface EnsureWorkspaceResult {
  written: string[]
}

export function ensureWorkspace(workspacePath: string, opts: { schemaPath?: string } = {}): EnsureWorkspaceResult {
  const written: string[] = []
  mkdirSync(workspacePath, { recursive: true })
  const rel = (p: string): string => p.slice(workspacePath.length + 1)
  const doc = (relPath: string, content: string): void => {
    const p = join(workspacePath, relPath)
    if (writeDoc(p, withMarker(content))) written.push(rel(p))
  }

  doc('AGENTS.md', buildAgentsMd())
  doc('CLAUDE.md', CLAUDE_MD)
  doc('.cursor/skills/new-hub-tool/SKILL.md', buildSkillMd())
  doc('.claude/skills/new-hub-tool/SKILL.md', buildSkillMd())

  if (opts.schemaPath && existsSync(opts.schemaPath)) {
    const p = join(workspacePath, 'tool.manifest.schema.json')
    if (writeIfChanged(p, readFileSync(opts.schemaPath, 'utf-8'))) written.push(rel(p))
  }

  const example = { id: 'example-tool', name: 'Example Tool', description: 'Starter example.', author: 'Your Name' }
  for (const kind of allKinds()) {
    const base = join(workspacePath, '_examples', kind.key)
    const manifest = JSON.stringify(buildManifestForKind(kind, example), null, 2) + '\n'
    const p = join(base, 'tool.manifest.json')
    if (writeIfChanged(p, manifest)) written.push(rel(p))
    for (const f of buildStarterFiles(kind, example)) {
      const fp = join(base, ...f.path.split('/'))
      if (writeIfChanged(fp, f.content)) written.push(rel(fp))
    }
  }
  return { written }
}

/**
 * Non-blocking twin of ensureWorkspace. Cloud-synced folders (Google Drive, etc.) make every
 * read/write a network round-trip; doing ~30 of them synchronously froze the whole app.
 */
export async function ensureWorkspaceAsync(
  workspacePath: string,
  opts: { schemaPath?: string } = {}
): Promise<EnsureWorkspaceResult> {
  const written: string[] = []
  const rel = (p: string): string => p.slice(workspacePath.length + 1)
  const read = async (p: string): Promise<string | null> => {
    try {
      return await readFile(p, 'utf-8')
    } catch {
      return null
    }
  }
  const writeChanged = async (p: string, content: string): Promise<boolean> => {
    if ((await read(p)) === content) return false
    await mkdir(dirname(p), { recursive: true })
    await writeFile(p, content)
    return true
  }
  const doc = async (relPath: string, content: string): Promise<void> => {
    const p = join(workspacePath, relPath)
    const existing = await read(p)
    if (existing !== null && !existing.includes(GENERATED_MARKER)) return
    if (await writeChanged(p, withMarker(content))) written.push(rel(p))
  }

  await mkdir(workspacePath, { recursive: true })
  await doc('AGENTS.md', buildAgentsMd())
  await doc('CLAUDE.md', CLAUDE_MD)
  await doc('.cursor/skills/new-hub-tool/SKILL.md', buildSkillMd())
  await doc('.claude/skills/new-hub-tool/SKILL.md', buildSkillMd())

  if (opts.schemaPath) {
    const schema = await read(opts.schemaPath)
    if (schema !== null) {
      const p = join(workspacePath, 'tool.manifest.schema.json')
      if (await writeChanged(p, schema)) written.push(rel(p))
    }
  }

  const example = { id: 'example-tool', name: 'Example Tool', description: 'Starter example.', author: 'Your Name' }
  for (const kind of allKinds()) {
    const base = join(workspacePath, '_examples', kind.key)
    const manifest = JSON.stringify(buildManifestForKind(kind, example), null, 2) + '\n'
    const p = join(base, 'tool.manifest.json')
    if (await writeChanged(p, manifest)) written.push(rel(p))
    for (const f of buildStarterFiles(kind, example)) {
      const fp = join(base, ...f.path.split('/'))
      if (await writeChanged(fp, f.content)) written.push(rel(fp))
    }
  }
  return { written }
}

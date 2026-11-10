import { existsSync, openSync, readSync, closeSync, statSync } from 'fs'
import { extname, join } from 'path'
import type { ToolManifest } from '../../shared/types'

/**
 * Builds the text shown in the "untrusted source" confirmation: which scripts
 * will run and their first lines. Pure Node so it can be unit tested.
 */

const MAX_LINES = 15
const MAX_LINE_CHARS = 160
const READ_BYTES = 4096
const BINARY_EXTS = new Set(['.exe', '.pkg', '.dll', '.dmg', '.msi', '.zip'])

export interface ScriptPreview {
  label: string
  /** Path as written in the manifest (relative to the tool source). */
  path: string
  /** First lines of the script, or a note when it can't be shown. */
  excerpt: string
}

function excerptOf(file: string): string {
  if (BINARY_EXTS.has(extname(file).toLowerCase())) return '(binary file, contents not shown)'
  try {
    if (!statSync(file).isFile()) return '(not a file)'
    const fd = openSync(file, 'r')
    try {
      const buf = Buffer.alloc(READ_BYTES)
      const n = readSync(fd, buf, 0, READ_BYTES, 0)
      const slice = buf.subarray(0, n)
      if (slice.includes(0)) return '(binary file, contents not shown)'
      const lines = slice.toString('utf-8').split(/\r?\n/)
      const shown = lines.slice(0, MAX_LINES).map((l) => (l.length > MAX_LINE_CHARS ? `${l.slice(0, MAX_LINE_CHARS)}…` : l))
      return shown.join('\n') + (lines.length > MAX_LINES || n === READ_BYTES ? '\n…' : '')
    } finally {
      closeSync(fd)
    }
  } catch {
    return '(could not read file)'
  }
}

function scriptPaths(tool: ToolManifest, platform: NodeJS.Platform): Array<{ label: string; path: string }> {
  const key = platform === 'win32' ? 'windows' : 'mac'
  const out: Array<{ label: string; path: string }> = []

  const installer = tool.platformInstaller?.[key]
  if (installer?.path) out.push({ label: 'Installer', path: installer.path })

  if (tool.toolType === 'bundle') {
    const add = (label: string, p?: { mac?: string; windows?: string }): void => {
      const v = p?.[key]
      if (v) out.push({ label, path: v })
    }
    add('After install', tool.postInstall)
    add('After update', tool.postUpdate)
    add('Before uninstall', tool.preUninstall)
  }
  return out
}

/**
 * @param sourceDir folder holding the tool's files, when they are already local.
 *                  Scripts inside a not-yet-extracted archive are listed without an excerpt.
 */
export function previewScripts(tool: ToolManifest, sourceDir: string | null, platform: NodeJS.Platform = process.platform): ScriptPreview[] {
  return scriptPaths(tool, platform).map(({ label, path }) => {
    const file = sourceDir ? join(sourceDir, path) : null
    const excerpt = file && existsSync(file) ? excerptOf(file) : '(inside the downloaded package; not available to preview yet)'
    return { label, path, excerpt }
  })
}

export function formatPreview(previews: ScriptPreview[]): string {
  if (previews.length === 0) return 'No script paths are declared; the tool runs its built-in installer steps.'
  return previews.map((p) => `${p.label}: ${p.path}\n${p.excerpt.split('\n').map((l) => `  ${l}`).join('\n')}`).join('\n\n')
}

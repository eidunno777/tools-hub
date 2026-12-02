import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import type { ToolManifest } from '../../shared/types'
import { hashToolDir } from './tool-files'

/**
 * "Always allow for this tool" for scripts an installer runs. The approval is keyed to a
 * content hash, so editing the scripts asks again. Pure Node (userData dir injected).
 */

const FILE = 'allowed-scripts.json'

type Allowed = Record<string, string>

function read(userDataDir: string): Allowed {
  try {
    const raw = JSON.parse(readFileSync(join(userDataDir, FILE), 'utf-8')) as unknown
    return raw && typeof raw === 'object' ? (raw as Allowed) : {}
  } catch {
    return {}
  }
}

/** Hash of what would run: the source folder when local, otherwise the manifest fields that pick the download. */
export function scriptContentHash(tool: ToolManifest, sourceDir: string | null): string {
  if (sourceDir) return hashToolDir(sourceDir)
  const h = createHash('sha1')
  h.update(JSON.stringify([tool.id, tool.version, tool.downloadUrl, tool.platformInstaller, tool.postInstall, tool.postUpdate, tool.preUninstall]))
  return h.digest('hex')
}

export function isScriptAllowed(userDataDir: string, toolId: string, hash: string): boolean {
  return read(userDataDir)[toolId] === hash
}

export function allowScripts(userDataDir: string, toolId: string, hash: string): void {
  const file = join(userDataDir, FILE)
  const all = read(userDataDir)
  all[toolId] = hash
  if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(all, null, 2))
}

export function forgetAllowedScripts(userDataDir: string, toolId: string): void {
  const all = read(userDataDir)
  if (!(toolId in all)) return
  delete all[toolId]
  writeFileSync(join(userDataDir, FILE), JSON.stringify(all, null, 2))
}

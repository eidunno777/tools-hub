import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'

/**
 * Tracks what each workspace tool looked like when it was last published, so
 * the workspace can show "changed since publish" without scanning the shared
 * folder (which may be a slow cloud drive). Stored in userData, never inside
 * the tool folder, so it doesn't affect content hashes.
 *
 * Pure Node (no electron import) so the MCP server can reuse it.
 */
export interface PublishRecord {
  toolId: string
  version: string
  /** Hash of the workspace tool folder right after publishing. */
  hash: string
  targetSourceId: string
  /** Absolute path of the published copy. */
  targetPath: string
  publishedAt: string
  /** Set only by Publish on this machine (not by pulling or adopting a copy). Proves authorship for removal. */
  publishedHere?: boolean
}

type PublishState = Record<string, PublishRecord>

const FILE = 'publish-state.json'

export function loadPublishState(stateDir: string): PublishState {
  try {
    const p = join(stateDir, FILE)
    if (!existsSync(p)) return {}
    return JSON.parse(readFileSync(p, 'utf-8')) as PublishState
  } catch {
    return {}
  }
}

export function getPublishRecord(stateDir: string, toolId: string): PublishRecord | undefined {
  return loadPublishState(stateDir)[toolId]
}

export function removePublishRecord(stateDir: string, toolId: string): void {
  const state = loadPublishState(stateDir)
  if (!(toolId in state)) return
  delete state[toolId]
  const tmp = join(stateDir, `${FILE}.tmp`)
  writeFileSync(tmp, JSON.stringify(state, null, 2))
  renameSync(tmp, join(stateDir, FILE))
}

export function savePublishRecord(stateDir: string, rec: PublishRecord): void {
  const state = loadPublishState(stateDir)
  state[rec.toolId] = rec
  mkdirSync(stateDir, { recursive: true })
  const tmp = join(stateDir, `${FILE}.tmp`)
  writeFileSync(tmp, JSON.stringify(state, null, 2))
  renameSync(tmp, join(stateDir, FILE))
}

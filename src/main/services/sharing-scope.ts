import { realpathSync } from 'fs'
import { relative, resolve, isAbsolute } from 'path'

export interface ScopeContext {
  /** Paths of enabled folder sources (team libraries already added on this machine). */
  folderSources: string[]
  /** Sync roots of Drive, Dropbox, OneDrive and iCloud found on this machine. */
  cloudRoots: string[]
  /** Folders the host apps load tools from (AE Scripts, C4D plugins...). */
  hostToolDirs: string[]
}

export type InPlaceScope =
  | { allowed: true; via: 'source' | 'cloud' | 'network'; label: string }
  | { allowed: false; reason: 'host' | 'local'; message: string }

export const LOCAL_ONLY_MESSAGE = 'Only this computer could see tools here. Copy them into your workspace, then Publish to share.'
export const HOST_FOLDER_MESSAGE = "This is an app's own tools folder. Moving files around inside it can stop tools from showing up. Copy them into your workspace instead."

const key = (p: string): string => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))

export function isUnder(child: string, parent: string): boolean {
  const rel = relative(key(parent), key(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** UNC share, or a mapped drive: Windows reports the real UNC path for those. */
export function isNetworkPath(path: string): boolean {
  const unc = (p: string): boolean => /^\\\\(?!\?\\[a-z]:)/i.test(p) || /^\\\\\?\\UNC\\/i.test(p)
  if (unc(path)) return true
  if (process.platform !== 'win32') return false
  try {
    return unc(realpathSync.native(path))
  } catch {
    return false
  }
}

/**
 * May `path` be managed in place? Only where another machine can reach the files: inside a team library
 * already added here, a detected cloud root, or a network share. Never inside a host app's tool folder.
 */
export function inPlaceScope(path: string, ctx: ScopeContext): InPlaceScope {
  if (ctx.hostToolDirs.some((d) => isUnder(path, d) || isUnder(d, path))) {
    return { allowed: false, reason: 'host', message: HOST_FOLDER_MESSAGE }
  }
  const source = ctx.folderSources.find((d) => isUnder(path, d))
  if (source) return { allowed: true, via: 'source', label: source }
  const cloud = ctx.cloudRoots.find((d) => isUnder(path, d))
  if (cloud) return { allowed: true, via: 'cloud', label: cloud }
  if (isNetworkPath(path)) return { allowed: true, via: 'network', label: path }
  return { allowed: false, reason: 'local', message: LOCAL_ONLY_MESSAGE }
}

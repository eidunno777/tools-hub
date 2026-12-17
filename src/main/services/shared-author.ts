import { userInfo } from 'os'
import { isAbsolute, relative, resolve } from 'path'
import type { PublishRecord } from './publish-state'

/**
 * Who may remove a tool from a team library. A team library is plain files with no accounts, so
 * this is a guard against accidents, not a security boundary: Drive's own permissions and trash are
 * the real backstop.
 */

export function resolveAuthorName(settingsAuthor?: string): string {
  const name = settingsAuthor?.trim()
  if (name) return name
  try {
    return userInfo().username
  } catch {
    return process.env.USERNAME || process.env.USER || 'Unknown'
  }
}

/** The name stamped on a shared copy: the publisher if known, else the manifest author. */
export function sharedCopyAuthor(manifest: { publishedBy?: string; author?: string }): string {
  return (manifest.publishedBy || manifest.author || '').trim()
}

const norm = (s: string): string => s.trim().toLowerCase()

export function sameAuthor(a: string, b: string): boolean {
  return !!a && !!b && norm(a) === norm(b)
}

export interface AuthorCheck {
  ok: boolean
  /** Shown when `ok` is false. */
  reason?: string
}

/**
 * Allowed if this machine published the tool (the record is written only by Publish, not by pulls
 * or "edit a copy"), or the configured author name matches the name on the shared copy.
 */
export function canRemoveShared(
  manifest: { publishedBy?: string; author?: string },
  authorName: string,
  record: PublishRecord | undefined,
  toolDir: string
): AuthorCheck {
  if (record?.publishedHere && resolve(record.targetPath) === resolve(toolDir)) return { ok: true }
  const owner = sharedCopyAuthor(manifest)
  if (sameAuthor(owner, authorName)) return { ok: true }
  return {
    ok: false,
    reason: owner
      ? `Only the author can remove this tool. It was published by "${owner}"; you are "${authorName}". Change your author name in Settings if that is you.`
      : 'This tool has no author recorded, so it can only be removed from a machine that published it.',
  }
}

/** True when `child` is strictly inside one of `roots` (never the root itself). */
export function insideAnyRoot(child: string, roots: string[]): boolean {
  return roots.some((root) => {
    const rel = relative(resolve(root), resolve(child))
    return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
  })
}

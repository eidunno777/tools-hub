import type { ToolManifest } from '../../shared/types'
import type { ToolSourceService } from '../sources/types'
import { ChecksumMismatchError } from './update-utils'

export type ResolvedSource = { ok: true; path: string | null; sourceId?: string } | { ok: false; error: string }

/**
 * Find the files to install for `tool`. A tool is bound to the source it was listed from: when that source
 * is available, no other source's copy of the same id is used. A failed checksum stops the install.
 */
export async function resolveToolSource(tool: ToolManifest, sources: ToolSourceService[]): Promise<ResolvedSource> {
  const own = sources.filter((s) => s.id === tool._sourceId)
  const pool = own.length > 0 ? own : sources
  for (const src of pool) {
    try {
      const path = await src.fetch(tool)
      if (path) return { ok: true, path, sourceId: src.id }
    } catch (err) {
      if (err instanceof ChecksumMismatchError) {
        return {
          ok: false,
          error: `"${tool.name}" did not match the checksum its publisher declared, so nothing was installed. Try again later, or ask the publisher to re-publish it.`,
        }
      }
      console.warn(`[install] ${src.id}.fetch(${tool.id}) failed:`, err)
    }
  }
  return { ok: true, path: null }
}

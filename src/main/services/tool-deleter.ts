import type { InstallResult, ToolManifest } from '../../shared/types'

/**
 * Orchestration for "Delete tool": uninstall from every host location, then (only if all of that
 * worked) move the workspace folder to the Trash and drop the hub's records. Side effects are
 * injected so the ordering and the partial-failure rule can be unit tested.
 */

export interface DeleteTarget {
  /** Host app path for per-version installs; undefined for host-agnostic tools. */
  appPath?: string
  label: string
}

export interface DeleteDeps {
  uninstall: (tool: ToolManifest, appPath?: string) => Promise<InstallResult>
  /** Move to the OS Trash / Recycle Bin. */
  trash: (path: string) => Promise<void>
  /** Remove ledger entries, publish record, seen-id, script approval. */
  cleanup: (toolId: string) => void
}

export interface DeleteOutcome {
  ok: boolean
  uninstalled: string[]
  failures: Array<{ label: string; error: string }>
  folderTrashed: boolean
  error?: string
}

/** `toolDir: null` uninstalls only (no folder to trash). */
export async function deleteToolEverywhere(
  tool: ToolManifest,
  toolDir: string | null,
  targets: DeleteTarget[],
  deps: DeleteDeps
): Promise<DeleteOutcome> {
  const uninstalled: string[] = []
  const failures: DeleteOutcome['failures'] = []

  for (const t of targets) {
    try {
      const r = await deps.uninstall(tool, t.appPath)
      if (r.success) uninstalled.push(t.label)
      else failures.push({ label: t.label, error: r.error ?? 'Uninstall failed' })
    } catch (err) {
      failures.push({ label: t.label, error: (err as Error).message })
    }
  }

  if (failures.length > 0) {
    return {
      ok: false,
      uninstalled,
      failures,
      folderTrashed: false,
      error: `Kept the tool folder because it could not be removed from: ${failures.map((f) => `${f.label} (${f.error})`).join('; ')}`,
    }
  }

  let folderTrashed = false
  if (toolDir) {
    try {
      await deps.trash(toolDir)
      folderTrashed = true
    } catch (err) {
      return { ok: false, uninstalled, failures, folderTrashed, error: `Uninstalled, but could not move the folder to the Trash: ${(err as Error).message}` }
    }
  }
  deps.cleanup(tool.id)
  return { ok: true, uninstalled, failures, folderTrashed }
}

/** Uninstall everywhere without touching the workspace folder. */
export async function uninstallEverywhere(
  tool: ToolManifest,
  targets: DeleteTarget[],
  deps: Pick<DeleteDeps, 'uninstall'>
): Promise<{ ok: boolean; uninstalled: string[]; failures: DeleteOutcome['failures'] }> {
  const out = await deleteToolEverywhere(tool, null, targets, { uninstall: deps.uninstall, trash: async () => {}, cleanup: () => {} })
  return { ok: out.ok, uninstalled: out.uninstalled, failures: out.failures }
}

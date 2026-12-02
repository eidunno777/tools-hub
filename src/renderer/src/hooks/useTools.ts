import { useState, useEffect, useCallback, useRef } from 'react'
import { toast } from 'sonner'
import type { Catalog, DetectedApps, ToolState, InstallStatus, InstallProgress } from '../../../shared/types'

/** True when the tool (or any of its per-version installs) has a newer version available. */
export function hasUpdate(ts: ToolState): boolean {
  if (ts.installStatus === 'update_available') return true
  return !!ts.versionStatus && Object.values(ts.versionStatus).includes('update_available')
}

export function useTools() {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [detectedApps, setDetectedApps] = useState<DetectedApps | null>(null)
  const [toolStates, setToolStates] = useState<ToolState[]>([])
  const [loading, setLoading] = useState(true)

  const loadData = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent) setLoading(true)
    try {
      // refreshCatalog clears both catalog and detectedApps caches,
      // so call it first before fetching detected apps
      const cat = forceRefresh
        ? await window.api.refreshCatalog()
        : await window.api.getCatalog()
      const apps = await window.api.getDetectedApps()

      setCatalog(cat)
      setDetectedApps(apps)

      const linkedIds = new Set(await window.api.getLinkedTools())

      // Check install status for each tool
      const states: ToolState[] = await Promise.all(
        cat.tools.map(async (tool) => {
          const status = (await window.api.checkInstallStatus(tool.id)) as InstallStatus
          const versionStatus = tool.requiresAppVersion
            ? ((await window.api.checkPerVersionStatus(tool.id)) as Record<string, InstallStatus>)
            : undefined
          return { tool, installStatus: status, versionStatus, linked: linkedIds.has(tool.id) }
        })
      )

      setToolStates(states)
    } catch (error) {
      console.error('Failed to load catalog:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Background Drive scan finished: reload quietly so new tools appear without Refresh.
  useEffect(() => {
    return window.api.onCatalogUpdated(() => {
      loadData(false, true)
    })
  }, [loadData])

  // A host app was added/changed: re-detect so its tools get install targets.
  useEffect(() => {
    return window.api.onHostsUpdated(() => {
      loadData(false, true)
    })
  }, [loadData])

  useEffect(() => {
    return window.api.onInstallNote(({ toolName, note }) => {
      toast.info(`${toolName}: ${note}`, { duration: 8000 })
    })
  }, [])

  // Listen for install progress
  useEffect(() => {
    const cleanup = window.api.onInstallProgress((progress: InstallProgress) => {
      setToolStates((prev) =>
        prev.map((ts) => {
          if (ts.tool.id !== progress.toolId) return ts

          if (progress.stage === 'done') {
            toast.success(`${ts.tool.name} installed`)
            window.api.getLinkedTools().then((ids) => {
              setToolStates((p) =>
                p.map((t) => (t.tool.id === ts.tool.id ? { ...t, linked: ids.includes(t.tool.id) } : t))
              )
            })
            // Refresh per-version status after install
            if (ts.tool.requiresAppVersion) {
              window.api.checkPerVersionStatus(ts.tool.id).then((vs) => {
                setToolStates((p) =>
                  p.map((t) =>
                    t.tool.id === ts.tool.id
                      ? { ...t, versionStatus: vs as Record<string, InstallStatus> }
                      : t
                  )
                )
              })
            }
            return { ...ts, installStatus: 'installed' as InstallStatus, installProgress: undefined, installMessage: undefined }
          }
          if (progress.stage === 'error') {
            toast.error(`${ts.tool.name}: ${progress.message || 'Install failed'}`)
            return {
              ...ts,
              installStatus: 'error' as InstallStatus,
              error: progress.message,
              installProgress: undefined,
              installMessage: undefined
            }
          }
          return {
            ...ts,
            installStatus: 'installing' as InstallStatus,
            installProgress: progress.progress,
            installMessage: progress.message
          }
        })
      )
    })

    return cleanup
  }, [])

  const installTool = useCallback(async (toolId: string, appPath?: string): Promise<boolean> => {
    setToolStates((prev) =>
      prev.map((ts) => {
        if (ts.tool.id !== toolId) return ts
        const isUpdate = appPath
          ? ts.versionStatus?.[appPath] === 'update_available'
          : ts.installStatus === 'update_available'
        const message = isUpdate ? 'Updating...' : 'Installing...'
        const updatedVersionStatus = appPath && ts.versionStatus
          ? { ...ts.versionStatus, [appPath]: 'installing' as InstallStatus }
          : ts.versionStatus
        return {
          ...ts,
          installStatus: 'installing' as InstallStatus,
          installProgress: 0,
          installMessage: message,
          versionStatus: updatedVersionStatus
        }
      })
    )

    const result = await window.api.installTool(toolId, appPath)
    if (!result.success) {
      toast.error(result.error || 'Install failed')
      // Re-query per-version status so a failed install doesn't leave the
      // version button stuck on "Installing...".
      const versionStatus = (await window.api.checkPerVersionStatus(toolId)) as Record<string, InstallStatus>
      setToolStates((prev) =>
        prev.map((ts) =>
          ts.tool.id === toolId
            ? {
                ...ts,
                installStatus: 'error' as InstallStatus,
                error: result.error,
                installProgress: undefined,
                installMessage: undefined,
                versionStatus: ts.tool.requiresAppVersion ? versionStatus : ts.versionStatus
              }
            : ts
        )
      )
      return false
    }
    if (result.note) toast.info(result.note, { duration: 8000 })
    return true
  }, [])

  const [updatingAll, setUpdatingAll] = useState(false)
  const updatingAllRef = useRef(false)
  const toolStatesRef = useRef(toolStates)
  toolStatesRef.current = toolStates

  const updateCount = toolStates.filter(hasUpdate).length

  /** Runs every pending update one after another, via the same IPC a card's Update button uses. */
  const updateAll = useCallback(async () => {
    if (updatingAllRef.current) return
    const jobs = toolStatesRef.current.flatMap((ts): { id: string; name: string; appPath?: string }[] => {
      if (ts.tool.requiresAppVersion && ts.versionStatus) {
        const perVersion = Object.entries(ts.versionStatus)
          .filter(([, s]) => s === 'update_available')
          .map(([appPath]) => ({ id: ts.tool.id, name: ts.tool.name, appPath }))
        if (perVersion.length > 0) return perVersion
      }
      return ts.installStatus === 'update_available' ? [{ id: ts.tool.id, name: ts.tool.name }] : []
    })
    if (jobs.length === 0) return

    updatingAllRef.current = true
    setUpdatingAll(true)
    const toastId = toast.loading(`Updating 1 of ${jobs.length}…`)
    let failed = 0
    try {
      for (let i = 0; i < jobs.length; i++) {
        toast.loading(`Updating ${jobs[i].name} (${i + 1} of ${jobs.length})…`, { id: toastId })
        if (!(await installTool(jobs[i].id, jobs[i].appPath))) failed++
      }
    } finally {
      updatingAllRef.current = false
      setUpdatingAll(false)
    }
    const ok = jobs.length - failed
    if (failed === 0) toast.success(`Updated ${ok} tool${ok === 1 ? '' : 's'}`, { id: toastId })
    else toast.error(`Updated ${ok}, ${failed} failed`, { id: toastId })
  }, [installTool])

  const uninstallTool = useCallback(async (toolId: string, appPath?: string) => {
    // Set uninstalling state
    setToolStates((prev) =>
      prev.map((ts) => {
        if (ts.tool.id !== toolId) return ts
        const updatedVersionStatus = appPath && ts.versionStatus
          ? { ...ts.versionStatus, [appPath]: 'uninstalling' as InstallStatus }
          : ts.versionStatus
        return {
          ...ts,
          installStatus: 'uninstalling' as InstallStatus,
          installMessage: 'Uninstalling...',
          versionStatus: updatedVersionStatus
        }
      })
    )

    const result = await window.api.uninstallTool(toolId, appPath)
    if (result.success) {
      const ts = toolStates.find((t) => t.tool.id === toolId)
      toast.success(`${ts?.tool.name || 'Tool'} uninstalled`)

      // Refresh status
      const status = (await window.api.checkInstallStatus(toolId)) as InstallStatus
      const tool = ts?.tool
      const versionStatus = tool?.requiresAppVersion
        ? ((await window.api.checkPerVersionStatus(toolId)) as Record<string, InstallStatus>)
        : undefined

      const linkedIds = await window.api.getLinkedTools()
      setToolStates((prev) =>
        prev.map((t) =>
          t.tool.id === toolId
            ? { ...t, installStatus: status, versionStatus, installMessage: undefined, linked: linkedIds.includes(toolId) }
            : t
        )
      )
    } else {
      toast.error(result.error || 'Uninstall failed')
      // Revert uninstalling state
      const status = (await window.api.checkInstallStatus(toolId)) as InstallStatus
      const ts = toolStates.find((t) => t.tool.id === toolId)
      const versionStatus = ts?.tool.requiresAppVersion
        ? ((await window.api.checkPerVersionStatus(toolId)) as Record<string, InstallStatus>)
        : undefined
      setToolStates((prev) =>
        prev.map((t) =>
          t.tool.id === toolId
            ? { ...t, installStatus: status, versionStatus, installMessage: undefined }
            : t
        )
      )
    }
  }, [toolStates])

  const refresh = useCallback(() => {
    loadData(true)
  }, [loadData])

  return {
    catalog,
    toolStates,
    detectedApps,
    loading,
    refresh,
    installTool,
    uninstallTool,
    updateAll,
    updateCount,
    updatingAll
  }
}

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Toaster, toast } from 'sonner'
import { Upload } from 'lucide-react'
import { ImportConfirmModal, type ConfirmItem } from './components/ImportConfirmModal'
import { NeedsSetupSection } from './components/NeedsSetupSection'
import { useUnmanaged } from './hooks/useUnmanaged'
import { AppHeader } from './components/AppHeader'
import { CategorySection } from './components/CategorySection'
import { ToolCard } from './components/ToolCard'
import { Sidebar } from './components/Sidebar'
import { AppIcon, appColor, sortCategories } from './lib/app-icons'
import { UpdateBanner } from './components/UpdateBanner'
import { SettingsPanel } from './components/SettingsPanel'
import { OnboardingModal } from './components/OnboardingModal'
import { NewToolModal } from './components/NewToolModal'
import { EditToolModal } from './components/EditToolModal'
import { useTools, hasUpdate } from './hooks/useTools'
import { useHosts } from './hooks/useHosts'
import { initHostSetup } from './hooks/useHostSetup'
import { ensureWorkspace } from './lib/workspace'
import { GetStartedCard } from './components/GetStartedCard'
import { useOnboardingProgress } from './hooks/useOnboardingProgress'
import { AuthoringContext } from './hooks/authoring-context'
import type { HubSettings } from '../../shared/settings-types'

export default function App() {
  const {
    catalog,
    toolStates: allToolStates,
    detectedApps,
    loading,
    refresh,
    installTool,
    uninstallTool,
    updateAll,
    updateCount,
    updatingAll
  } = useTools()
  useHosts() // loads custom host kinds into the renderer's kind table
  useEffect(() => initHostSetup(), [])
  const [search, setSearch] = useState('')
  const [updatesOnly, setUpdatesOnly] = useState(false)
  const filtering = search.trim() !== '' || updatesOnly
  const toolStates = useMemo(() => {
    const q = search.trim().toLowerCase()
    return allToolStates.filter((ts) => {
      if (updatesOnly && !hasUpdate(ts)) return false
      if (!q) return true
      return ts.tool.name.toLowerCase().includes(q) || (ts.tool.description ?? '').toLowerCase().includes(q)
    })
  }, [allToolStates, search, updatesOnly])
  const [appVersion, setAppVersion] = useState<string>('')
  const [showSettings, setShowSettings] = useState(false)
  const [showNewTool, setShowNewTool] = useState(false)
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  const [editingToolId, setEditingToolId] = useState<string | null>(null)
  const [settings, setSettings] = useState<HubSettings | null>(null)
  const [settingsLoading, setSettingsLoading] = useState(true)
  const [settingsFocus, setSettingsFocus] = useState<'shared' | 'ai' | undefined>()
  const progress = useOnboardingProgress(settings, allToolStates, showSettings)
  const { items: unmanaged, reload: reloadUnmanaged } = useUnmanaged()
  const [confirm, setConfirm] = useState<{ items: ConfirmItem[]; mode: 'import' | 'in-place' } | null>(null)
  const [dragging, setDragging] = useState(false)
  const needsSetupRef = useRef<HTMLDivElement>(null)

  /** Analyse paths (dropped or picked) and open the confirm form. */
  const addPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return
      const before = await window.api.getSettings()
      let s = before
      if (!before.workspacePath) {
        try {
          s = await ensureWorkspace()
        } catch {
          /* handled below */
        }
        if (!s.workspacePath) {
          toast.error('Could not set up a workspace folder. Choose one in Settings.')
          setShowSettings(true)
          return
        }
        setSettings(s)
        refresh()
      }
      const res = await window.api.analyzeImport(paths)
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      setConfirm({ items: res.items, mode: 'import' })
    },
    [refresh]
  )

  const pickAndAdd = useCallback(
    async (mode: 'files' | 'folder') => {
      addPaths(await window.api.pickImportPaths(mode))
    },
    [addPaths]
  )

  // Window-level drop zone. dragenter/leave fire per child element, so count depth.
  useEffect(() => {
    let depth = 0
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setDragging(true)
    }
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragging(false)
      const paths = Array.from(e.dataTransfer?.files ?? [])
        .map((f) => window.api.getPathForFile(f))
        .filter(Boolean)
      addPaths(paths)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [addPaths])

  useEffect(() => {
    window.api.getAppVersion().then(setAppVersion).catch(() => {})
  }, [])

  // Right-click > "Edit with AI..." on a card.
  useEffect(() => window.api.onEditTool(setEditingToolId), [])

  // Load settings to decide whether to show onboarding
  useEffect(() => {
    window.api.getSettings().then((s) => {
      setSettings(s)
      setSettingsLoading(false)
    }).catch(() => setSettingsLoading(false))
  }, [])

  const handleOnboardingComplete = (saved: HubSettings) => {
    setSettings(saved)
    // Trigger a refresh so the catalog picks up newly-added sources
    refresh()
  }

  const handleSourcesChanged = () => {
    window.api.getSettings().then(setSettings).catch(() => {})
    refresh()
  }

  const openSettings = (focus?: 'shared' | 'ai') => {
    setSettingsFocus(focus)
    setShowSettings(true)
  }

  const dismissChecklist = async () => {
    const current = await window.api.getSettings()
    setSettings(await window.api.setSettings({ ...current, checklistDismissed: true }))
  }

  const handleRerunSetup = () => {
    setShowSettings(false)
    window.api.getSettings().then(setSettings).catch(() => {})
  }

  const showOnboarding = !settingsLoading && settings !== null && !settings.onboardingComplete

  if (settingsLoading || loading) {
    return (
      <div className="flex items-center justify-center h-screen" style={{ background: '#000000' }}>
        <div className="text-white/60 text-sm">Loading tools...</div>
      </div>
    )
  }

  const categories = sortCategories(catalog?.categories || [])

  const canPublish = !!settings?.sources.some((s) => s.type === 'folder' && s.enabled)

  const selectedInfo = selectedCategory ? categories.find((c) => c.id === selectedCategory) : undefined
  const selectedTools = selectedInfo
    ? toolStates.filter((t) => t.tool.category === selectedInfo.id)
    : []

  const editing = editingToolId ? allToolStates.find((t) => t.tool.id === editingToolId) : undefined

  return (
    <AuthoringContext.Provider value={{ canPublish, refreshSources: handleSourcesChanged, editTool: setEditingToolId }}>
    <div className="h-screen flex flex-col text-white" style={{ background: '#000000' }}>
      {showOnboarding && (
        <OnboardingModal onComplete={handleOnboardingComplete} />
      )}

      {showNewTool && <NewToolModal onClose={() => setShowNewTool(false)} />}

      {editing && (
        <EditToolModal
          toolId={editing.tool.id}
          toolName={editing.tool.name}
          linked={!!editing.linked}
          canPublish={canPublish}
          onReinstall={() => installTool(editing.tool.id)}
          onClose={() => setEditingToolId(null)}
        />
      )}

      {confirm && (
        <ImportConfirmModal
          items={confirm.items}
          mode={confirm.mode}
          onClose={() => {
            // The main process rescans after each write, which refreshes the catalog.
            setConfirm(null)
            reloadUnmanaged()
          }}
        />
      )}

      {dragging && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 pointer-events-none">
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-blue-400/60 px-16 py-12 text-blue-200">
            <Upload size={28} />
            <p className="text-sm font-medium">Drop to add tools</p>
            <p className="text-[11px] text-white/40">Folders, scripts, plugins or zip files</p>
          </div>
        </div>
      )}

      <UpdateBanner />
      <AppHeader
        onRefresh={refresh}
        onNewTool={() => setShowNewTool(true)}
        onAddExisting={pickAndAdd}
        search={search}
        onSearchChange={setSearch}
        updateCount={updateCount}
        updatingAll={updatingAll}
        onUpdateAll={updateAll}
        needsSetupCount={unmanaged.length}
        onShowNeedsSetup={() => {
          setSelectedCategory(null)
          requestAnimationFrame(() =>
            needsSetupRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          )
        }}
      />

      <div className="flex flex-1 min-h-0">
      <Sidebar
        categories={categories}
        toolStates={toolStates}
        selected={selectedCategory}
        onSelect={setSelectedCategory}
        settingsOpen={showSettings}
        onToggleSettings={() => {
          setSettingsFocus(undefined)
          setShowSettings((v) => !v)
        }}
        updatesOnly={updatesOnly}
        onToggleUpdatesOnly={() => setUpdatesOnly((v) => !v)}
        updateCount={updateCount}
        settingsPanel={
          showSettings && (
            <SettingsPanel
              key={settingsFocus ?? 'default'}
              focus={settingsFocus}
              onClose={() => setShowSettings(false)}
              onSourcesChanged={handleSourcesChanged}
              onRerunSetup={handleRerunSetup}
            />
          )
        }
      />
      <div className="flex-1 min-w-0 flex flex-col">
      <div className="flex-1 overflow-y-auto px-4 pb-6">
        {selectedCategory ? (
          <div className="mt-4">
            <div className="flex items-center gap-3 py-2 px-1">
              {selectedInfo && <AppIcon category={selectedInfo} size={36} />}
              <div className="min-w-0">
                <h2
                  className="text-sm font-semibold"                >
                  {selectedInfo?.name ?? selectedCategory}
                </h2>
                <p className="text-[11px] text-white/40">
                  {selectedTools.length} tool{selectedTools.length === 1 ? '' : 's'}
                </p>
              </div>
            </div>
            {selectedTools.length > 0 ? (
              <div className="space-y-2 ml-1 mt-2">
                {selectedTools.map((toolState) => (
                  <ToolCard
                    key={toolState.tool.id}
                    toolState={toolState}
                    detectedApps={detectedApps}
                    categoryColor={selectedInfo ? appColor(selectedInfo) : '#888888'}
                    appVersion={appVersion}
                    onInstall={installTool}
                    onUninstall={uninstallTool}
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-20 text-white/30">
                <p className="text-sm">No tools for {selectedInfo?.name ?? selectedCategory}</p>
                <button
                  onClick={() => setSelectedCategory(null)}
                  className="mt-3 text-xs text-blue-400 hover:text-blue-300 transition-colors"
                >
                  Back to all tools →
                </button>
              </div>
            )}
          </div>
        ) : (
        <>
        {progress && (
          <GetStartedCard
            progress={progress}
            onDismiss={dismissChecklist}
            actions={{
              source: () => openSettings('shared'),
              ai: () => openSettings('ai'),
              create: () => setShowNewTool(true),
            }}
          />
        )}
        <div ref={needsSetupRef}>
          <NeedsSetupSection
            items={unmanaged}
            onGenerate={(item) => setConfirm({ items: [item], mode: 'in-place' })}
            onChanged={reloadUnmanaged}
          />
        </div>
        {categories.map((category) => {
          const categoryTools = toolStates.filter((t) => t.tool.category === category.id)
          if (categoryTools.length === 0) return null
          return (
            <CategorySection
              key={category.id}
              category={category}
              tools={categoryTools}
              detectedApps={detectedApps}
              appVersion={appVersion}
              onInstall={installTool}
              onUninstall={uninstallTool}
            />
          )
        })}
        {toolStates.length === 0 && filtering && allToolStates.length > 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-white/30">
            <p className="text-sm">
              {updatesOnly && !search.trim() ? 'No updates available' : 'No tools match your filters'}
            </p>
            <button
              onClick={() => {
                setSearch('')
                setUpdatesOnly(false)
              }}
              className="mt-3 text-xs text-blue-400 hover:text-blue-300 transition-colors"
            >
              Clear filters
            </button>
          </div>
        )}
        {allToolStates.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <p className="text-sm font-medium text-white/70">No tools yet</p>
            <p className="mt-1 max-w-xs text-xs text-white/40 text-balance">
              {settings?.intent === 'install'
                ? 'A tool is a script or plugin for one of your apps. Add the folder your team shares to see them here.'
                : settings?.intent === 'author'
                  ? 'A tool is a script or plugin for one of your apps. Describe one and your AI builds it for you.'
                  : 'A tool is a script or plugin for one of your apps. Add a shared folder to get your team\u2019s tools, or make your own.'}
            </p>
            <div className="mt-5 flex flex-col items-center gap-2">
              {settings?.intent !== 'author' && (
                <button
                  onClick={() => openSettings('shared')}
                  className={
                    settings?.intent === 'install'
                      ? 'px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 transition-colors'
                      : 'text-xs text-blue-400 hover:text-blue-300 transition-colors'
                  }
                >
                  {settings?.intent === 'install' ? 'Add a shared folder' : 'Add a shared folder or GitHub source →'}
                </button>
              )}
              {settings?.intent !== 'install' && (
                <button
                  onClick={() => setShowNewTool(true)}
                  className={
                    settings?.intent === 'author'
                      ? 'px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 transition-colors'
                      : 'text-xs text-blue-400 hover:text-blue-300 transition-colors'
                  }
                >
                  {settings?.intent === 'author' ? 'Create your first tool' : 'Create your first tool →'}
                </button>
              )}
            </div>
          </div>
        )}
        </>
        )}
      </div>

      {appVersion && (
        <div className="px-4 py-1.5 text-right text-white/20 text-[10px] border-t border-white/[0.04]">
          v{appVersion}
        </div>
      )}
      </div>
      </div>
      <Toaster position="bottom-right" theme="dark" />
    </div>
    </AuthoringContext.Provider>
  )
}

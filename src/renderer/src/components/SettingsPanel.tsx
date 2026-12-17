import { useState, useEffect, useCallback, type ReactNode } from 'react'
import { ConnectAiSection } from './ConnectAiSection'
import { SettingsAccordion } from './SettingsAccordion'
import { AddHostModal } from './AddHostModal'
import { useHosts } from '../hooks/useHosts'
import { useHostSetup, startHostSetup, cancelHostSetup, dismissHostSetup } from '../hooks/useHostSetup'
import { targetNeedsVersion, type HostDef } from '../../../shared/host-defs'
import { X, Check, Loader2, Plus, Pencil, Trash2, FolderOpen, ToggleLeft, ToggleRight, Cpu, Github, ChevronDown, ShieldAlert, ShieldCheck, AlertTriangle, Bot } from 'lucide-react'
import { toast } from 'sonner'
import type { HubSettings, ToolSource } from '../../../shared/settings-types'

const HOST_LABELS: Record<string, string> = {
  aftereffects: 'After Effects',
  cinema4d: 'Cinema 4D',
  houdini: 'Houdini',
  photoshop: 'Photoshop',
  illustrator: 'Illustrator',
  blender: 'Blender',
  unreal: 'Unreal Engine',
  unity: 'Unity (Project folder)',
  cavalry: 'Cavalry',
  premiere: 'Premiere Pro',
  zbrush: 'ZBrush',
  touchdesigner: 'TouchDesigner',
  nuke: 'Nuke',
}

// Sub-heading inside an accordion: smaller and dimmer than the accordion title so the hierarchy reads top-down.
const SUB_LABEL = 'text-[10px] font-semibold uppercase tracking-wider text-white/40'

type SectionId = 'tools' | 'ai' | 'warnings' | 'hosts'

interface Props {
  onClose: () => void
  onSourcesChanged: () => void
  /** Open with the shared-folders list or the AI Agents section expanded. */
  focus?: 'shared' | 'ai'
  /** Called after the first-run flag is reset, so the app can show the setup modal. */
  onRerunSetup: () => void
}

function slugify(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').toLowerCase().slice(-40)
}

export function SettingsPanel({ onClose, onSourcesChanged, focus, onRerunSetup }: Props) {
  const [settings, setSettings] = useState<HubSettings | null>(null)
  // Accordion: only one section open at a time; clicking the open one closes it.
  const [sharedOpen, setSharedOpen] = useState(focus === 'shared')
  const [openSection, setOpenSection] = useState<SectionId | null>(focus === 'ai' ? 'ai' : 'tools')
  const toggleSection = (id: SectionId) => setOpenSection((cur) => (cur === id ? null : id))
  const [addingRepo, setAddingRepo] = useState(false)
  const [repoInput, setRepoInput] = useState('')
  const [repoError, setRepoError] = useState<string | null>(null)
  const [manifestErrors, setManifestErrors] = useState<Array<{ path: string; errors: string[] }>>([])
  const { snapshot: hosts, reload: reloadHosts } = useHosts()
  const [hostModal, setHostModal] = useState<{ existing?: { def: HostDef; file: string }; review?: { def: HostDef; summary?: string } } | null>(null)
  const setup = useHostSetup()

  const reload = useCallback(() => {
    window.api.getSettings().then(setSettings)
    window.api.getManifestErrors().then(setManifestErrors).catch(() => {})
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hostModal && !e.defaultPrevented) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hostModal, onClose])

  const persist = useCallback(async (updated: HubSettings, opts: { rescan?: boolean } = {}) => {
    const saved = await window.api.setSettings(updated)
    setSettings(saved)
    if (opts.rescan !== false) onSourcesChanged()
  }, [onSourcesChanged])

  const fixManifest = useCallback(
    async (manifestPath: string) => {
      const res = await window.api.repairManifest(manifestPath)
      if (!res.ok) {
        toast.error(res.error)
      } else if (res.changed.length === 0) {
        toast.error('Nothing could be fixed automatically. Edit the manifest by hand.')
      } else if (res.remainingErrors.length) {
        toast.warning(`Fixed ${res.changed.join(', ')}. ${res.remainingErrors.length} issue(s) remain.`)
      } else {
        toast.success(`Fixed ${res.changed.join(', ')}`)
      }
      reload() // the main process already rescanned, which refreshes the catalog
    },
    [reload]
  )

  const addFolder = useCallback(async () => {
    const path = await window.api.openFolderDialog()
    if (!path || !settings) return
    const existing = settings.sources.find((s) => s.path === path)
    if (existing) return
    const folderName = path.split(/[\\/]/).pop() ?? path
    const newSource: ToolSource = {
      id: slugify(path),
      type: 'folder',
      path,
      label: folderName,
      enabled: true,
      trust: 'untrusted',
    }
    await persist({ ...settings, sources: [...settings.sources, newSource] })
  }, [settings, persist])

  const addGitHub = useCallback(async () => {
    if (!settings) return
    // Accept "owner/repo" or a pasted github.com URL.
    const repo = repoInput
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '')
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      setRepoError('Use the form owner/repo')
      return
    }
    if (settings.sources.some((s) => s.githubRepo?.toLowerCase() === repo.toLowerCase())) {
      setRepoError('Already added')
      return
    }
    const newSource: ToolSource = {
      id: slugify(repo),
      type: 'github',
      githubRepo: repo,
      label: repo.split('/')[1],
      enabled: true,
      trust: 'untrusted',
    }
    await persist({ ...settings, sources: [...settings.sources, newSource] })
    setRepoInput('')
    setRepoError(null)
    setAddingRepo(false)
  }, [settings, persist, repoInput])

  const toggleTrust = useCallback(async (id: string) => {
    if (!settings) return
    await persist({
      ...settings,
      sources: settings.sources.map((s) =>
        s.id === id ? { ...s, trust: s.trust === 'trusted' ? 'untrusted' : 'trusted' } : s
      ),
    })
  }, [settings, persist])

  const removeSource = useCallback(async (id: string) => {
    if (!settings) return
    await persist({ ...settings, sources: settings.sources.filter((s) => s.id !== id) })
  }, [settings, persist])

  const toggleSource = useCallback(async (id: string) => {
    if (!settings) return
    await persist({
      ...settings,
      sources: settings.sources.map((s) => s.id === id ? { ...s, enabled: !s.enabled } : s),
    })
  }, [settings, persist])

  const customHosts = hosts?.custom ?? []
  const pickAppFolder = async (hostId: string): Promise<void> => {
    const path = await window.api.openFolderDialog()
    if (!path || !settings) return
    await persist({ ...settings, hostOverrides: { ...settings.hostOverrides, [hostId]: path } })
  }

  const clearAppFolder = async (hostId: string): Promise<void> => {
    if (!settings) return
    const next = { ...settings.hostOverrides }
    delete next[hostId]
    await persist({ ...settings, hostOverrides: next })
  }

  /** One row per host app: built-in and added-by-you look the same, apart from their actions. */
  const renderHostRow = (o: { id: string; name: string; sub: string; title?: string; canOverride: boolean; actions?: ReactNode }): ReactNode => {
    const path = settings?.hostOverrides?.[o.id]
    return (
      <div key={o.id} className="flex items-center gap-2 rounded-md bg-white/[0.03] border border-white/[0.06] px-2.5 py-1.5">
        <div className="flex-1 min-w-0">
          <p className="text-xs text-white/75 truncate">{o.name}</p>
          <p className={`text-[9px] truncate ${path ? 'text-blue-300/70' : 'text-white/30'}`} title={path ?? o.title ?? o.sub}>
            {path ? `Installed at ${path}` : o.sub}
          </p>
        </div>
        {o.canOverride && path && (
          <button onClick={() => clearAppFolder(o.id)} className="text-white/30 hover:text-white/70" title="Go back to auto-detect">
            <X size={12} />
          </button>
        )}
        {o.canOverride && (
          <button onClick={() => pickAppFolder(o.id)} className="text-white/30 hover:text-white/70" title="Choose where this app is installed">
            <FolderOpen size={13} />
          </button>
        )}
        {o.actions}
      </div>
    )
  }
  const removeHost = useCallback(
    async (name: string, file: string) => {
      if (!window.confirm(`Remove ${name}? Tools already made for it stay in your workspace but can't be installed until it is added again.`)) return
      const res = await window.api.deleteHost(file)
      if (!res.ok) toast.error(res.errors.join(' '))
      else await reloadHosts()
    },
    [reloadHosts]
  )

  const sharedSources = (settings?.sources ?? []).filter((s) => s.type !== 'workspace')
  const overrideCount = Object.values(settings?.hostOverrides ?? {}).filter(Boolean).length

  return (
    <>
      {hostModal && (
        <AddHostModal
          existing={hostModal.existing}
          review={hostModal.review}
          appPaths={settings?.hostOverrides ?? {}}
          locations={hosts?.locations ?? []}
          onClose={() => setHostModal(null)}
          onSaved={async (appPath) => {
            if (appPath && settings) {
              const next = { ...settings.hostOverrides }
              if (appPath.path) next[appPath.id] = appPath.path
              else delete next[appPath.id]
              await persist({ ...settings, hostOverrides: next })
            }
            reloadHosts()
          }}
        />
      )}
      {/* Click-away layer. Sits under the sidebar (z-0 vs its z-20) so the rail stays usable. */}
      <div className="fixed inset-0 z-0 bg-black/50 animate-fade-in" onClick={onClose} />

      {/* Drawer anchored to the sidebar's right edge */}
      <div
        role="dialog"
        aria-label="Settings"
        className="absolute left-full inset-y-0 z-10 w-[450px] flex flex-col bg-[#0e0e0e] border-r border-white/10 shadow-[8px_0_32px_rgba(0,0,0,0.6)] animate-drawer-in"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h2 className="text-sm font-semibold text-white">Settings</h2>
          <button
            onClick={onClose}
            className="text-white/40 hover:text-white/80 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <SettingsAccordion
            title="Tool Sources"
            icon={<FolderOpen size={13} className="text-white/40" />}
            open={openSection === 'tools'}
            onToggle={() => toggleSection('tools')}
          >
            <div>
              <h4 className={SUB_LABEL}>My tools</h4>
              <p className="text-[10px] leading-relaxed text-white/30 mt-1.5 mb-3">
                Your tools live here, live-linked into your apps. Put it in a cloud-synced folder to use it on multiple computers.
                Tools you bring in are copied here unless you choose to keep them where they are.
              </p>

            <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] p-3 space-y-2">
              <p className="text-[10px] text-white/30">Workspace folder</p>
              <p className="text-xs text-white/70 break-all">
                {settings?.workspacePath || <span className="text-white/30">Not set</span>}
              </p>
              <div className="flex items-center gap-3">
                <button
                  onClick={async () => {
                    const path = await window.api.openFolderDialog()
                    if (path && settings) await persist({ ...settings, workspacePath: path })
                  }}
                  className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
                >
                  {settings?.workspacePath ? 'Change…' : 'Choose…'}
                </button>
                {settings?.workspacePath && (
                  <>
                    <button
                      onClick={() => window.api.openWorkspaceFolder()}
                      className="text-xs text-white/40 hover:text-white/70 transition-colors"
                    >
                      Open
                    </button>
                    <button
                      onClick={() => settings && persist({ ...settings, workspacePath: undefined })}
                      className="text-xs text-white/30 hover:text-red-400 transition-colors"
                    >
                      Clear
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="mt-3 space-y-1">
              <label className="text-[10px] text-white/30">Author name</label>
              <input
                key={settings?.authorName ?? ''}
                type="text"
                placeholder="Your name"
                defaultValue={settings?.authorName ?? ''}
                onBlur={(e) => {
                  if (!settings) return
                  const v = e.target.value.trim()
                  if (v !== (settings.authorName ?? '')) persist({ ...settings, authorName: v || undefined }, { rescan: false })
                }}
                className="w-full text-xs bg-white/[0.04] border border-white/[0.06] rounded px-2 py-1.5 text-white/70 placeholder-white/20 focus:outline-none focus:border-white/20 transition-colors"
              />
            </div>

            {sharedSources.length > 0 && (
            <div className="mt-3 space-y-1">
              <label className="text-[10px] text-white/30">Publish to</label>
              <p className="text-[10px] text-white/20">Which team library Publish sends your tools to.</p>
              <select
                value={settings?.defaultPublishTarget ?? ''}
                onChange={(e) => settings && persist({ ...settings, defaultPublishTarget: e.target.value || undefined }, { rescan: false })}
                className="w-full text-xs bg-[#1a1a1a] border border-white/[0.06] rounded px-2 py-1.5 text-white/70 focus:outline-none focus:border-white/20"
              >
                <option value="">First team library</option>
                {settings?.sources
                  .filter((s) => s.type === 'folder')
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label || s.path}
                    </option>
                  ))}
              </select>
            </div>
            )}

            </div>

            <div className="mt-5 pt-4 border-t border-white/[0.06]">
              <button
                onClick={() => setSharedOpen((v) => !v)}
                aria-expanded={sharedOpen}
                className="w-full flex items-center gap-2 text-left group"
              >
                <h4 className={`flex-1 ${SUB_LABEL} group-hover:text-white/60 transition-colors`}>Team library</h4>
                <span className="text-[9px] text-white/30">{sharedSources.length > 0 ? sharedSources.length : 'Optional'}</span>
                <ChevronDown size={11} className={`text-white/30 transition-transform ${sharedOpen ? 'rotate-180' : ''}`} />
              </button>
              {!sharedOpen && (
                <p className="mt-1 text-[10px] text-white/30 truncate">
                  {sharedSources.length === 0
                    ? 'Only needed to share tools with a team.'
                    : sharedSources.map((s) => s.label || s.githubRepo || s.path).join(', ')}
                </p>
              )}
              {sharedOpen && (
                <div className="mt-3">
            <div>
              <p className="text-[10px] text-white/30 mb-2">
                Use a team's tools, or share yours, via a synced folder or GitHub repo. Everyone on the same source sees the same tools.
                A folder of scripts without manifests works too: they show up under "Needs setup".
              </p>
              <div className="flex items-center mb-3">
                <div className="flex items-center gap-3">
                <button
                  onClick={addFolder}
                  className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 transition-colors"
                >
                  <FolderOpen size={12} />
                  Folder
                </button>
                <button
                  onClick={() => { setAddingRepo((v) => !v); setRepoError(null) }}
                  className="flex items-center gap-1 text-xs text-purple-400 hover:text-purple-300 transition-colors"
                >
                  <Github size={12} />
                  GitHub
                </button>
                </div>
              </div>

            {addingRepo && (
              <div className="mb-3">
                <div className="flex gap-2">
                  <input
                    autoFocus
                    value={repoInput}
                    onChange={(e) => { setRepoInput(e.target.value); setRepoError(null) }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') addGitHub()
                      if (e.key === 'Escape') setAddingRepo(false)
                    }}
                    placeholder="owner/repo or GitHub URL"
                    className="flex-1 min-w-0 rounded-md bg-white/[0.06] border border-white/10 px-2 py-1 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-purple-400/50"
                  />
                  <button
                    onClick={addGitHub}
                    className="rounded-md bg-purple-500/20 border border-purple-500/30 px-2 py-1 text-xs text-purple-300 hover:bg-purple-500/30 transition-colors"
                  >
                    Add
                  </button>
                </div>
                {repoError && <p className="mt-1 text-[11px] text-red-400">{repoError}</p>}
              </div>
            )}

            {settings === null && (
              <p className="text-xs text-white/30">Loading…</p>
            )}

            {settings !== null && sharedSources.length === 0 && (
              <div className="rounded-lg border border-dashed border-white/10 p-4 text-center">
                <FolderOpen size={20} className="mx-auto mb-2 text-white/20" />
                <p className="text-[11px] text-white/30">No team library</p>
                <p className="text-[10px] text-white/20 mt-0.5 text-balance">Only needed to share tools with a team.</p>
              </div>
            )}

            <div className="space-y-2">
              {sharedSources.map((source) => (
                <div
                  key={source.id}
                  className="flex items-start gap-2 rounded-lg bg-white/[0.04] border border-white/[0.06] p-3"
                >
                  {source.type === 'github'
                    ? <Github size={14} className="mt-0.5 shrink-0 text-purple-400/70" />
                    : <FolderOpen size={14} className="mt-0.5 shrink-0 text-white/40" />
                  }
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs font-medium text-white truncate">
                        {source.label || source.path?.split(/[\\/]/).pop() || source.githubRepo}
                      </p>
                      {source.type === 'github' && (
                        <span className="text-[9px] px-1 rounded bg-purple-500/10 text-purple-400 border border-purple-500/20">
                          GitHub
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-white/30 truncate mt-0.5">
                      {source.type === 'github' ? source.githubRepo : source.path}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => toggleTrust(source.id)}
                      title={source.trust === 'trusted' ? 'Trusted — click to untrust' : 'Untrusted — click to trust'}
                      className={`transition-colors ${source.trust === 'trusted' ? 'text-emerald-400/70 hover:text-emerald-400' : 'text-amber-400/60 hover:text-amber-400'}`}
                    >
                      {source.trust === 'trusted' ? <ShieldCheck size={13} /> : <ShieldAlert size={13} />}
                    </button>
                    <button
                      onClick={() => toggleSource(source.id)}
                      className={`transition-colors ${source.enabled ? 'text-blue-400 hover:text-blue-300' : 'text-white/20 hover:text-white/40'}`}
                      title={source.enabled ? 'Disable' : 'Enable'}
                    >
                      {source.enabled ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
                    </button>
                    <button
                      onClick={() => removeSource(source.id)}
                      className="text-white/20 hover:text-red-400 transition-colors disabled:opacity-20 disabled:hover:text-white/20"
                      title="Remove"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            </div>
                </div>
              )}
            </div>          </SettingsAccordion>

          <SettingsAccordion
            title="AI Agents"
            icon={<Bot size={13} className="text-white/40" />}
            open={openSection === 'ai'}
            onToggle={() => toggleSection('ai')}
          >
            <ConnectAiSection />
          </SettingsAccordion>

          {/* Manifest validation warnings */}
          {manifestErrors.length > 0 && (
            <SettingsAccordion
              title={`Manifest Warnings (${manifestErrors.length})`}
              tone="warn"
              icon={<AlertTriangle size={13} className="text-amber-400/70" />}
              open={openSection === 'warnings'}
              onToggle={() => toggleSection('warnings')}
            >
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {manifestErrors.map((e, i) => (
                  <div key={i} className="rounded-md bg-amber-500/5 border border-amber-500/15 p-2">
                    <div className="flex items-center gap-2">
                      <p className="flex-1 text-[9px] text-amber-400/60 truncate font-mono" title={e.path}>
                        {e.path.split(/[\\/]/).slice(-2).join('/')}
                      </p>
                      <button
                        onClick={() => fixManifest(e.path)}
                        className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/25 text-[9px] text-amber-200 hover:bg-amber-500/25"
                        title="Re-detect and fill in missing or invalid fields"
                      >
                        Fix
                      </button>
                    </div>
                    {e.errors.map((err, j) => (
                      <p key={j} className="text-[9px] text-amber-300/50 mt-0.5">• {err}</p>
                    ))}
                  </div>
                ))}
              </div>
            </SettingsAccordion>
          )}

          {/* Host path overrides */}
          <SettingsAccordion
            title="Host Apps"
            icon={<Cpu size={13} className="text-white/40" />}
            open={openSection === 'hosts'}
            onToggle={() => toggleSection('hosts')}
            badge={
              setup?.running ? (
                <span className="flex items-center gap-1 text-[9px] px-1.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20">
                  <Loader2 size={9} className="animate-spin" /> Setting up
                </span>
              ) : overrideCount > 0 ? (
                <span className="text-[9px] px-1.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                  {overrideCount} set
                </span>
              ) : undefined
            }
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <p className="text-[10px] text-white/30">
                Where Tools Hub installs tools. Built-in apps are found automatically; add any other app that has a plugins, scripts or skills folder.
              </p>
              <button
                onClick={() => setHostModal({})}
                className="shrink-0 flex items-center gap-1 text-[10px] text-blue-300 hover:text-blue-200"
              >
                <Plus size={11} /> Add host app
              </button>
            </div>

            {setup && (
              <div className="mb-3 rounded-md border border-blue-400/20 bg-blue-500/[0.06] px-2.5 py-2">
                {setup.running ? (
                  <div className="flex items-center gap-2">
                    <Loader2 size={13} className="shrink-0 animate-spin text-blue-300" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-white/80 truncate">Setting up {setup.appName}</p>
                      <p className="text-[9px] text-white/40 truncate">{setup.steps[setup.steps.length - 1] ?? 'Starting…'}</p>
                    </div>
                    <button onClick={cancelHostSetup} className="text-[10px] text-white/40 hover:text-white/80">Stop</button>
                  </div>
                ) : setup.done ? (
                  <div className="flex items-center gap-2">
                    <Check size={13} className="shrink-0 text-emerald-400" />
                    <p className="min-w-0 flex-1 text-xs text-white/80 truncate">{setup.appName} is ready</p>
                    <button
                      onClick={() => {
                        const def = hosts?.custom.find((h) => h.def.id === setup.done?.hostId)?.def
                        if (def) setHostModal({ review: { def, summary: setup.done?.summary } })
                        dismissHostSetup()
                      }}
                      className="text-[10px] text-blue-300 hover:text-blue-200"
                    >
                      Review
                    </button>
                    <button onClick={dismissHostSetup} className="text-white/30 hover:text-white/70" title="Dismiss"><X size={12} /></button>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <p className="flex gap-1.5 text-[10px] text-amber-300/80 whitespace-pre-wrap">
                      <AlertTriangle size={11} className="mt-px shrink-0" /> {setup.error}
                    </p>
                    <div className="flex gap-3">
                      <button onClick={() => startHostSetup(setup.appName, setup.agentId)} className="text-[10px] text-blue-300 hover:text-blue-200">Try again</button>
                      <button onClick={dismissHostSetup} className="text-[10px] text-white/40 hover:text-white/80">Dismiss</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {(hosts?.issues ?? []).map((i) => (
              <div key={i.file} className="mb-2 rounded-md bg-amber-500/5 border border-amber-500/15 p-2">
                <p className="text-[9px] text-amber-400/60 truncate font-mono" title={i.file}>
                  {i.file.split(/[\\/]/).slice(-2).join('/')}
                </p>
                {i.errors.slice(0, 3).map((err, j) => (
                  <p key={j} className="text-[9px] text-amber-300/50 mt-0.5">• {err}</p>
                ))}
              </div>
            ))}

            {customHosts.length > 0 && (
              <>
                <p className="text-[9px] uppercase tracking-wider text-white/25 mb-1.5">Added by you</p>
                <div className="space-y-1 mb-4">
                  {customHosts.map((h) =>
                    renderHostRow({
                      id: h.def.id,
                      name: h.def.displayName,
                      sub: h.locationLabel,
                      title: h.file,
                      canOverride: !!h.def.detect || Object.values(h.def.targets).some(targetNeedsVersion),
                      actions: (
                        <>
                          <button onClick={() => setHostModal({ existing: { def: h.def, file: h.file } })} className="text-white/30 hover:text-white/70" title="Edit">
                            <Pencil size={12} />
                          </button>
                          <button onClick={() => removeHost(h.def.displayName, h.file)} className="text-white/30 hover:text-red-300" title="Remove">
                            <Trash2 size={12} />
                          </button>
                        </>
                      ),
                    })
                  )}
                </div>
                <p className="text-[9px] uppercase tracking-wider text-white/25 mb-1.5">Built in</p>
              </>
            )}
            <div className="space-y-1">
              {Object.entries(HOST_LABELS).map(([hostId, label]) =>
                renderHostRow({ id: hostId, name: label, sub: 'Auto-detected', canOverride: true })
              )}
            </div>
          </SettingsAccordion>

          <div className="pt-1 pb-2">
            <button
              onClick={async () => {
                if (!settings) return
                await persist({ ...settings, onboardingComplete: false, checklistDismissed: false }, { rescan: false })
                onRerunSetup()
              }}
              className="text-xs text-white/40 hover:text-white/70 transition-colors"
              title="Walk through the welcome setup again. Your sources and workspace are kept."
            >
              Re-run setup
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
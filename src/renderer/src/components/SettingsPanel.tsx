import { useState, useEffect, useCallback } from 'react'
import { ConnectAiSection } from './ConnectAiSection'
import { SettingsAccordion } from './SettingsAccordion'
import { X, Trash2, FolderOpen, ToggleLeft, ToggleRight, RefreshCw, Cpu, Github, Users, ChevronDown, ShieldAlert, ShieldCheck, AlertTriangle, Bot } from 'lucide-react'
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
  unity: 'Unity (project folder for packages/assets)',
  cavalry: 'Cavalry',
  premiere: 'Premiere Pro',
  zbrush: 'ZBrush',
  touchdesigner: 'TouchDesigner',
}

type SectionId = 'tools' | 'ai' | 'warnings' | 'hosts'

interface Props {
  onClose: () => void
  onSourcesChanged: () => void
}

function slugify(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').toLowerCase().slice(-40)
}

export function SettingsPanel({ onClose, onSourcesChanged }: Props) {
  const [settings, setSettings] = useState<HubSettings | null>(null)
  const [saving, setSaving] = useState(false)
  // Accordion: only one section open at a time; clicking the open one closes it.
  const [sharedOpen, setSharedOpen] = useState(false)
  const [openSection, setOpenSection] = useState<SectionId | null>('tools')
  const toggleSection = (id: SectionId) => setOpenSection((cur) => (cur === id ? null : id))
  const [addingRepo, setAddingRepo] = useState(false)
  const [repoInput, setRepoInput] = useState('')
  const [repoError, setRepoError] = useState<string | null>(null)
  const [manifestErrors, setManifestErrors] = useState<Array<{ path: string; errors: string[] }>>([])

  const reload = useCallback(() => {
    window.api.getSettings().then(setSettings)
    window.api.getManifestErrors().then(setManifestErrors).catch(() => {})
  }, [])

  useEffect(() => {
    reload()
  }, [reload])

  const persist = useCallback(async (updated: HubSettings, opts: { rescan?: boolean } = {}) => {
    setSaving(true)
    try {
      const saved = await window.api.setSettings(updated)
      setSettings(saved)
      if (opts.rescan !== false) onSourcesChanged()
    } finally {
      setSaving(false)
    }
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

  const sharedSources = (settings?.sources ?? []).filter((s) => s.type !== 'workspace')
  const overrideCount = Object.values(settings?.hostOverrides ?? {}).filter(Boolean).length

  return (
    <div className="fixed inset-0 z-50 flex" onClick={onClose}>
      {/* Backdrop */}
      <div className="flex-1 bg-black/40" />

      {/* Panel */}
      <div
        className="w-80 h-full flex flex-col bg-[#111] border-l border-white/10 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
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
            title="Tools & Sources"
            icon={<FolderOpen size={13} className="text-white/40" />}
            open={openSection === 'tools'}
            onToggle={() => toggleSection('tools')}
          >
            <div>
              <p className="text-xs font-semibold text-white/80 mb-1">My workspace</p>
              <p className="text-[10px] text-white/30 mb-3">
                Where your own tools live. Tools here can be installed straight into your apps and stay live-linked, so edits
                show up right away. On two computers? Put this folder in Drive, Dropbox or OneDrive. Your tools stay private
                unless you add a shared folder below and publish to it.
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

            </div>

            <div className="mt-5 pt-4 border-t border-white/[0.06]">
              <button
                onClick={() => setSharedOpen((v) => !v)}
                aria-expanded={sharedOpen}
                className="w-full flex items-center gap-2 text-left group"
              >
                <Users size={12} className="text-white/40" />
                <span className="flex-1 text-[11px] font-semibold text-white/60 group-hover:text-white/80 transition-colors">
                  Shared folders
                </span>
                <span className="text-[9px] text-white/30">{sharedSources.length > 0 ? sharedSources.length : 'Optional'}</span>
                <ChevronDown size={12} className={`text-white/40 transition-transform ${sharedOpen ? 'rotate-180' : ''}`} />
              </button>
              {!sharedOpen && (
                <p className="mt-1 text-[10px] text-white/30 truncate">
                  {sharedSources.length === 0
                    ? 'Only needed to use or share tools with a team.'
                    : sharedSources.map((s) => s.label || s.githubRepo || s.path).join(', ')}
                </p>
              )}
              {sharedOpen && (
                <div className="mt-3">
                  <p className="text-[10px] text-white/30 mb-3">
                    Add a folder or GitHub repo to use a team's tools or to share yours: Drive, Dropbox, a network share.
                    Everyone using the same folder sees the same tools.
                  </p>
            <div>
              <div className="flex items-center justify-between mb-1">
                <span />
                <div className="flex items-center gap-2">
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
              <p className="text-[10px] text-white/30 mb-3">
                Optional. Add a folder only to share tools with other people or use a team's tools: Drive, Dropbox, a network
                share or a GitHub repo. Everyone using the same folder sees the same tools.
              </p>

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
                <p className="text-xs text-white/30">No shared folders.</p>
                <p className="text-xs text-white/20 mt-0.5">Only needed to use or share tools with a team.</p>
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

            {sharedSources.length > 0 && (
            <div className="mt-3 space-y-1">
              <label className="text-[10px] text-white/30">Publish to</label>
              <p className="text-[10px] text-white/20">Which shared folder your workspace tools are copied to.</p>
              <select
                value={settings?.defaultPublishTarget ?? ''}
                onChange={(e) => settings && persist({ ...settings, defaultPublishTarget: e.target.value || undefined }, { rescan: false })}
                className="w-full text-xs bg-[#1a1a1a] border border-white/[0.06] rounded px-2 py-1.5 text-white/70 focus:outline-none focus:border-white/20"
              >
                <option value="">First shared folder</option>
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
                </div>
              )}
            </div>          </SettingsAccordion>

          <SettingsAccordion
            title="Connect AI apps"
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
            title="Host App Overrides"
            icon={<Cpu size={13} className="text-white/40" />}
            open={openSection === 'hosts'}
            onToggle={() => toggleSection('hosts')}
            badge={
              overrideCount > 0 ? (
                <span className="text-[9px] px-1.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                  {overrideCount} set
                </span>
              ) : undefined
            }
          >
            <p className="text-[10px] text-white/30 mb-3">
              Override the auto-detected install path for a host app.
              Leave blank to use auto-detection.
            </p>
            <div className="space-y-2">
              {Object.entries(HOST_LABELS).map(([hostId, label]) => (
                <div key={hostId} className="flex items-center gap-2">
                  <span className="text-xs text-white/50 w-24 shrink-0">{label}</span>
                  <input
                    key={`${hostId}:${settings?.hostOverrides?.[hostId] ?? ''}`}
                    type="text"
                    placeholder="auto-detect"
                    defaultValue={settings?.hostOverrides?.[hostId] ?? ''}
                    onBlur={(e) => {
                      if (!settings) return
                      const v = e.target.value.trim()
                      if (v === (settings.hostOverrides?.[hostId] ?? '')) return
                      const next = { ...settings.hostOverrides }
                      if (v) next[hostId] = v; else delete next[hostId]
                      persist({ ...settings, hostOverrides: next })
                    }}
                    className="flex-1 text-[10px] bg-white/[0.04] border border-white/[0.06] rounded px-2 py-1.5 text-white/70 placeholder-white/20 focus:outline-none focus:border-white/20 transition-colors"
                  />
                  <button
                    onClick={async () => {
                      const path = await window.api.openFolderDialog()
                      if (!path || !settings) return
                      await persist({ ...settings, hostOverrides: { ...settings.hostOverrides, [hostId]: path } })
                    }}
                    className="shrink-0 text-white/30 hover:text-white/60 transition-colors"
                    title="Browse"
                  >
                    <FolderOpen size={13} />
                  </button>
                </div>
              ))}
            </div>
          </SettingsAccordion>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/10">
          <button
            onClick={() => { onSourcesChanged(); onClose() }}
            disabled={saving}
            className="w-full flex items-center justify-center gap-2 py-2 rounded-lg bg-white/[0.06] hover:bg-white/10 text-xs text-white/70 transition-colors disabled:opacity-50"
          >
            <RefreshCw size={12} />
            Rescan &amp; Close
          </button>
        </div>
      </div>
    </div>
  )
}

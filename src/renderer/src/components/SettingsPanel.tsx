import { useState, useEffect, useCallback } from 'react'
import { X, Plus, Trash2, FolderOpen, ToggleLeft, ToggleRight, RefreshCw, Cpu, Github, ChevronDown, ShieldAlert, ShieldCheck, AlertTriangle } from 'lucide-react'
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
  const [hostsOpen, setHostsOpen] = useState(false)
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

  const persist = useCallback(async (updated: HubSettings) => {
    setSaving(true)
    try {
      const saved = await window.api.setSettings(updated)
      setSettings(saved)
      onSourcesChanged()
    } finally {
      setSaving(false)
    }
  }, [onSourcesChanged])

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
      trust: 'trusted',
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

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {/* Tool Sources */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-semibold text-white/50 uppercase tracking-wider">
                Tool Sources
              </h3>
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

            {settings !== null && settings.sources.length === 0 && (
              <div className="rounded-lg border border-dashed border-white/10 p-4 text-center">
                <FolderOpen size={20} className="mx-auto mb-2 text-white/20" />
                <p className="text-xs text-white/30">No sources configured.</p>
                <p className="text-xs text-white/20 mt-0.5">Add a folder to get started.</p>
              </div>
            )}

            <div className="space-y-2">
              {settings?.sources.map((source) => (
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
                      {source.type === 'folder' ? source.path : source.githubRepo}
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
                      className="text-white/20 hover:text-red-400 transition-colors"
                      title="Remove"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Manifest validation warnings */}
          {manifestErrors.length > 0 && (
            <section>
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle size={13} className="text-amber-400/70" />
                <h3 className="text-xs font-semibold text-amber-400/70 uppercase tracking-wider">
                  Manifest Warnings ({manifestErrors.length})
                </h3>
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {manifestErrors.map((e, i) => (
                  <div key={i} className="rounded-md bg-amber-500/5 border border-amber-500/15 p-2">
                    <p className="text-[9px] text-amber-400/60 truncate font-mono" title={e.path}>
                      {e.path.split(/[\\/]/).slice(-2).join('/')}
                    </p>
                    {e.errors.map((err, j) => (
                      <p key={j} className="text-[9px] text-amber-300/50 mt-0.5">• {err}</p>
                    ))}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Host path overrides */}
          <section>
            <button
              onClick={() => setHostsOpen((v) => !v)}
              aria-expanded={hostsOpen}
              className="w-full flex items-center gap-2 mb-3 text-left group"
            >
              <Cpu size={13} className="text-white/40" />
              <h3 className="flex-1 text-xs font-semibold text-white/50 group-hover:text-white/70 uppercase tracking-wider transition-colors">
                Host App Overrides
              </h3>
              {overrideCount > 0 && (
                <span className="text-[9px] px-1.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
                  {overrideCount} set
                </span>
              )}
              <ChevronDown
                size={13}
                className={`text-white/40 transition-transform ${hostsOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {hostsOpen && (
            <>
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
            </>
            )}
          </section>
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

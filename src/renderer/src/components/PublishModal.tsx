import { useEffect, useRef, useState } from 'react'
import { Loader2, X, Upload, AlertTriangle, FolderOpen, Users } from 'lucide-react'
import { toast } from 'sonner'
import type { ToolManifest } from '../../../shared/types'
import type { BumpKind } from '../../../shared/authoring-types'
import { bumpSemver } from '../../../shared/semver'
import { isShareTarget, type HubSettings, type ToolSource } from '../../../shared/settings-types'
import { useAuthoring } from '../hooks/authoring-context'

interface Props {
  tool: ToolManifest
  onClose: () => void
}

const BUMPS: Array<{ kind: BumpKind; label: string; hint: string }> = [
  { kind: 'patch', label: 'Patch', hint: 'Small fix' },
  { kind: 'minor', label: 'Minor', hint: 'New feature' },
  { kind: 'major', label: 'Major', hint: 'Big change' },
  { kind: 'none', label: 'Keep', hint: 'Same version' },
]

export function PublishModal({ tool, onClose }: Props) {
  const backdropPress = useRef(false)
  const [bump, setBump] = useState<BumpKind>('patch')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ code: string; message: string; details?: string[] } | null>(null)
  const [diff, setDiff] = useState<{ published: boolean; added: string[]; removed: string[]; modified: string[] } | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [settings, setSettings] = useState<HubSettings | null>(null)
  const { refreshSources } = useAuthoring()

  const folders = (settings?.sources ?? []).filter((s) => isShareTarget(s, settings?.defaultPublishTarget))
  const target = folders.find((s) => s.id === settings?.defaultPublishTarget) ?? folders[0]

  useEffect(() => {
    window.api.getSettings().then(setSettings)
    window.api.getToolDiff(tool.id).then((d) => d.ok && setDiff(d))
    window.api.validateTool(tool.id).then((v) => {
      if (!v.ok) return
      setWarnings(v.warnings)
      if (v.errors.length) setError({ code: 'invalid_manifest', message: 'The manifest has problems.', details: v.errors })
    })
  }, [tool.id])

  const publish = async (force = false) => {
    setBusy(true)
    setError(null)
    try {
      const res = await window.api.publishTool(tool.id, bump, force)
      if (res.ok) {
        toast.success(`${tool.name} published as v${res.version}`)
        onClose()
      } else {
        setError({ code: res.code, message: res.error, details: res.details })
      }
    } finally {
      setBusy(false)
    }
  }

  const pull = async () => {
    setBusy(true)
    try {
      const res = await window.api.pullTool(tool.id)
      if (res.ok) {
        toast.success(`Pulled v${res.version} into My Tools`)
        onClose()
      } else {
        setError({ code: res.code, message: res.error })
      }
    } finally {
      setBusy(false)
    }
  }

  const addSharedFolder = async () => {
    const path = await window.api.openFolderDialog()
    if (!path || !settings) return
    const existing = settings.sources.find((s) => s.path === path)
    const label = path.split(/[\\/]/).pop() ?? path
    const source: ToolSource = existing ?? {
      id: path.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').toLowerCase().slice(-40),
      type: 'folder',
      path,
      label,
      enabled: true,
      trust: 'untrusted',
      origin: 'user',
    }
    const saved = await window.api.setSettings({
      ...settings,
      sources: existing ? settings.sources.map((s) => (s.id === existing.id ? { ...s, enabled: true, origin: 'user' as const } : s)) : [...settings.sources, source],
      defaultPublishTarget: source.id,
    })
    setSettings(saved)
    refreshSources()
  }

  const chooseTarget = async (id: string) => {
    if (!settings) return
    setSettings(await window.api.setSettings({ ...settings, defaultPublishTarget: id }))
  }

  const changes = diff ? diff.added.length + diff.removed.length + diff.modified.length : 0

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
      onMouseDown={(e) => { backdropPress.current = e.target === e.currentTarget }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropPress.current) onClose()
        backdropPress.current = false
      }}
    >
      <div
        className="w-full max-w-md rounded-xl bg-[#111] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">Publish {tool.name}</h2>
            <p className="text-[11px] text-white/40 mt-0.5">
              v{tool.version} → v{bumpSemver(tool.version, bump)}
            </p>
          </div>
          <button onClick={onClose} className="text-white/40 hover:text-white/80">
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {settings && !target && (
            <div className="rounded-lg border border-dashed border-white/15 bg-white/[0.03] px-4 py-4 text-center">
              <Users size={18} className="mx-auto mb-2 text-white/30" />
              <p className="text-xs font-medium text-white/80">No team library yet</p>
              <p className="text-[11px] text-white/40 mt-1 text-balance">
                Publishing copies this tool into a folder other people (or your other computers) can see, like a Drive,
                Dropbox or OneDrive folder. Your tool already works from My Tools without it.
              </p>
              <button
                onClick={addSharedFolder}
                className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30"
              >
                <FolderOpen size={12} />
                Choose team library folder…
              </button>
            </div>
          )}

          {target && (
            <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-3 py-2.5">
              <p className="text-[10px] uppercase tracking-wide text-white/30">Publishing to</p>
              <div className="flex items-center gap-2 mt-1">
                <FolderOpen size={14} className="shrink-0 text-white/40" />
                {folders.length > 1 ? (
                  <select
                    value={target.id}
                    onChange={(e) => chooseTarget(e.target.value)}
                    className="flex-1 min-w-0 text-xs bg-[#1a1a1a] border border-white/10 rounded px-2 py-1 text-white/80 focus:outline-none"
                  >
                    {folders.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label || s.path}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-xs font-medium text-white/80 truncate">{target.label || target.path}</p>
                )}
              </div>
              <p className="text-[10px] text-white/30 truncate mt-1" title={target.path}>
                {target.path}
              </p>
              <p className="text-[10px] text-white/40 mt-1.5">
                Anyone with this folder, teammates or your other computers, gets the tool once it syncs.
                {tool._publishedVersion !== undefined && ` Last published as v${tool._publishedVersion}.`}
              </p>
              <button onClick={addSharedFolder} className="text-[10px] text-blue-400 hover:text-blue-300 mt-1.5">
                Add another folder…
              </button>
            </div>
          )}

          <div className="grid grid-cols-4 gap-2">
            {BUMPS.map((b) => (
              <button
                key={b.kind}
                onClick={() => setBump(b.kind)}
                className={`rounded-lg border px-2 py-2 text-left transition-colors ${
                  bump === b.kind
                    ? 'bg-blue-500/20 border-blue-500/40 text-blue-200'
                    : 'bg-white/[0.04] border-white/10 text-white/50 hover:bg-white/[0.08]'
                }`}
              >
                <p className="text-xs font-medium">{b.label}</p>
                <p className="text-[10px] opacity-60">{b.hint}</p>
              </button>
            ))}
          </div>

          {diff && (
            <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-3 py-2 text-[11px] text-white/50">
              {!diff.published ? (
                <p>First publish: all files will be copied to the team library.</p>
              ) : changes === 0 ? (
                <p>No file changes since the last publish.</p>
              ) : (
                <p>
                  {diff.modified.length} changed, {diff.added.length} added, {diff.removed.length} removed since last publish.
                </p>
              )}
            </div>
          )}

          {warnings.map((w) => (
            <p key={w} className="text-[11px] text-amber-300/70">
              • {w}
            </p>
          ))}

          {error && (
            <div className="rounded-lg bg-red-500/10 border border-red-500/20 px-3 py-2">
              <p className="flex items-start gap-1.5 text-xs text-red-300">
                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                {error.message}
              </p>
              {error.details?.map((d) => (
                <p key={d} className="text-[10px] text-red-300/60 mt-1 font-mono">
                  {d}
                </p>
              ))}
              {(error.code === 'newer_remote' || error.code === 'other_author') && (
                <div className="flex gap-2 mt-2">
                  {error.code === 'newer_remote' && (
                    <button onClick={pull} className="text-xs px-2 py-1 rounded bg-white/10 text-white/80 hover:bg-white/20">
                      Pull into My Tools
                    </button>
                  )}
                  <button onClick={() => publish(true)} className="text-xs px-2 py-1 rounded bg-red-500/20 text-red-200 hover:bg-red-500/30">
                    Publish anyway
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-white/10">
          <button onClick={onClose} className="text-xs text-white/40 hover:text-white/70 px-3 py-2">
            Cancel
          </button>
          <button
            onClick={() => publish(false)}
            disabled={busy || !target}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 disabled:opacity-50"
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Upload size={12} />}
            Publish
          </button>
        </div>
      </div>
    </div>
  )
}

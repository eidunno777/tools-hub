import { useEffect, useMemo, useState } from 'react'
import { X, Loader2, FolderOpen, Check, Sparkles } from 'lucide-react'
import { kindsForHost, listKindHosts, toKebab } from '../../../shared/tool-kinds'
import type { HubSettings } from '../../../shared/settings-types'
import type { CreateToolResponse } from '../../../shared/authoring-types'
import { CopyAiPromptButton } from './CopyAiPromptButton'

interface Props {
  onClose: () => void
  /** Called after a tool is written so the caller can refresh. */
  onCreated?: () => void
}

type Created = Extract<CreateToolResponse, { ok: true }>

export function NewToolModal({ onClose, onCreated }: Props) {
  const hosts = useMemo(() => listKindHosts(), [])
  const [settings, setSettings] = useState<HubSettings | null>(null)
  const [hostId, setHostId] = useState(hosts[0]?.id ?? '')
  const kinds = useMemo(() => kindsForHost(hostId), [hostId])
  const [kindKey, setKindKey] = useState(kinds[0]?.key ?? '')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<Created | null>(null)

  useEffect(() => {
    window.api.getSettings().then(setSettings)
  }, [])

  useEffect(() => {
    if (!kinds.some((k) => k.key === kindKey)) setKindKey(kinds[0]?.key ?? '')
  }, [kinds, kindKey])

  const kind = kinds.find((k) => k.key === kindKey)

  const chooseWorkspace = async () => {
    const path = await window.api.openFolderDialog()
    if (!path || !settings) return
    setSettings(await window.api.setSettings({ ...settings, workspacePath: path }))
  }

  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await window.api.createTool({ kindKey, name, description })
      if (res.ok) {
        setCreated(res)
        onCreated?.()
        window.api.openToolFolder(res.manifest.id)
      } else {
        setError(res.error)
      }
    } finally {
      setBusy(false)
    }
  }

  const noWorkspace = settings !== null && !settings.workspacePath

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={onClose}>
      <div
        className="w-full max-w-md max-h-[90vh] flex flex-col rounded-xl bg-[#111] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h2 className="text-sm font-semibold text-white">{created ? 'Tool created' : 'New tool'}</h2>
          <button onClick={onClose} className="text-white/40 hover:text-white/80">
            <X size={16} />
          </button>
        </div>

        {created ? (
          <div className="px-5 py-4 space-y-3 overflow-y-auto">
            <p className="flex items-center gap-2 text-xs text-emerald-300">
              <Check size={13} /> {created.manifest.name} is in your workspace as a draft.
            </p>
            <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-3 py-2">
              <p className="text-[10px] uppercase tracking-wider text-white/30 mb-1">Files</p>
              {created.files.map((f) => (
                <p key={f} className="text-[11px] text-white/60 font-mono">
                  {f}
                </p>
              ))}
            </div>
            <p className="text-xs text-white/60">
              <span className="text-white/80">How to test:</span> {created.howToTest}
            </p>
            {created.binary && (
              <p className="text-[11px] text-amber-300/70">
                This tool type needs a binary file. Drop it into the folder, then publish.
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                onClick={() => window.api.openToolFolder(created.manifest.id)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] text-xs text-white/70 hover:bg-white/10"
              >
                <FolderOpen size={12} /> Open folder
              </button>
              <CopyAiPromptButton kindKey={kindKey} toolName={created.manifest.name} />
            </div>
          </div>
        ) : (
          <div className="px-5 py-4 space-y-4 overflow-y-auto">
            {noWorkspace && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/20 px-3 py-2.5">
                <p className="text-xs text-amber-200">Pick a folder to keep your tools in first.</p>
                <button
                  onClick={chooseWorkspace}
                  className="mt-2 flex items-center gap-1.5 text-xs text-blue-300 hover:text-blue-200"
                >
                  <FolderOpen size={12} /> Choose workspace folder…
                </button>
              </div>
            )}

            <div>
              <label className="text-[11px] text-white/40">Host app</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {hosts.map((h) => (
                  <button
                    key={h.id}
                    onClick={() => setHostId(h.id)}
                    className={`px-2.5 py-1 rounded-md border text-xs transition-colors ${
                      hostId === h.id
                        ? 'bg-blue-500/20 border-blue-500/40 text-blue-200'
                        : 'bg-white/[0.04] border-white/10 text-white/50 hover:bg-white/[0.08]'
                    }`}
                  >
                    {h.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[11px] text-white/40">Type</label>
              <div className="mt-1.5 space-y-1.5">
                {kinds.map((k) => (
                  <button
                    key={k.key}
                    onClick={() => setKindKey(k.key)}
                    className={`w-full text-left rounded-lg border px-3 py-2 transition-colors ${
                      kindKey === k.key
                        ? 'bg-blue-500/15 border-blue-500/40'
                        : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]'
                    }`}
                  >
                    <p className="text-xs text-white/80">{k.label}</p>
                    <p className="text-[10px] text-white/35 mt-0.5">{k.summary}</p>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[11px] text-white/40">Name</label>
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && name.trim() && !busy && !noWorkspace && create()}
                placeholder="My Awesome Tool"
                className="mt-1.5 w-full rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-1.5 text-xs text-white placeholder:text-white/25 focus:outline-none focus:border-blue-400/50"
              />
              {name.trim() && (
                <p className="text-[10px] text-white/25 mt-1">
                  id: <span className="font-mono">{toKebab(name) || '—'}</span>
                </p>
              )}
            </div>

            <div>
              <label className="text-[11px] text-white/40">Description (optional)</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What does it do?"
                className="mt-1.5 w-full rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-1.5 text-xs text-white placeholder:text-white/25 focus:outline-none focus:border-blue-400/50"
              />
            </div>

            {error && <p className="text-xs text-red-400">{error}</p>}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-white/10">
          {!created && kind ? (
            <CopyAiPromptButton kindKey={kindKey} toolName={name} subtle icon={<Sparkles size={11} />} />
          ) : (
            <span />
          )}
          {created ? (
            <button onClick={onClose} className="px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30">
              Done
            </button>
          ) : (
            <button
              onClick={create}
              disabled={busy || !name.trim() || noWorkspace || !kind}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 disabled:opacity-40"
            >
              {busy && <Loader2 size={12} className="animate-spin" />}
              Create
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

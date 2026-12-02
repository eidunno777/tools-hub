import { useEffect, useMemo, useState } from 'react'
import { X, Loader2, FileText, FolderOpen, Archive, ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { kindsForHost, listKindHosts, getKind } from '../../../shared/tool-kinds'
import type { InferredManifest } from '../../../shared/authoring-types'

export interface ConfirmItem {
  path: string
  name: string
  isFile: boolean
  isZip?: boolean
  alreadyManaged?: boolean
  sourceLabel?: string
  draft: InferredManifest
  /** Matches a workspace tool: confirming updates it instead of adding a new one. */
  updatesToolId?: string
  updatesToolName?: string
  changedFiles?: number
}

interface Props {
  items: ConfirmItem[]
  /** import: copy into the workspace. in-place: write the manifest where it is. */
  mode: 'import' | 'in-place'
  onClose: (changed: boolean) => void
}

const CONFIDENCE_STYLE = {
  high: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
  low: 'bg-red-500/15 text-red-300 border-red-500/25',
} as const

export function ImportConfirmModal({ items, mode, onClose }: Props) {
  const [index, setIndex] = useState(0)
  const [added, setAdded] = useState(0)
  const item = items[index]

  const [draft, setDraft] = useState<InferredManifest>(item.draft)
  const [name, setName] = useState(item.draft.manifest.name)
  const [id, setId] = useState(item.draft.manifest.id)
  const [description, setDescription] = useState(item.draft.manifest.description ?? '')
  const [version, setVersion] = useState(item.draft.manifest.version ?? '1.0.0')
  const [kindKey, setKindKey] = useState<string | undefined>(item.draft.kindKey)
  const [pickHost, setPickHost] = useState(item.draft.needsHostChoice)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A loose file that merely shares a file name with a tool can be added as its own tool instead.
  const [asNew, setAsNew] = useState(false)
  const updating = mode === 'import' && !!item.updatesToolId && !asNew

  const hosts = useMemo(() => listKindHosts(), [])
  const [hostId, setHostId] = useState(getKind(item.draft.kindKey ?? '')?.hostId ?? hosts[0]?.id ?? '')
  const kinds = useMemo(() => kindsForHost(hostId), [hostId])

  // Load the next queued item into the form.
  useEffect(() => {
    const d = items[index].draft
    setDraft(d)
    setName(d.manifest.name)
    setId(d.manifest.id)
    setDescription(d.manifest.description ?? '')
    setVersion(d.manifest.version ?? '1.0.0')
    setKindKey(d.kindKey)
    setPickHost(d.needsHostChoice)
    setHostId(getKind(d.kindKey ?? '')?.hostId ?? hosts[0]?.id ?? '')
    setError(null)
    setAsNew(false)
  }, [index, items, hosts])

  const next = (didAdd: boolean) => {
    const total = added + (didAdd ? 1 : 0)
    if (index + 1 >= items.length) {
      onClose(total > 0)
    } else {
      setAdded(total)
      setIndex(index + 1)
    }
  }

  const chooseKind = async (key: string) => {
    setKindKey(key)
    // Re-run inference with the user's choice so version/description come from the right file.
    const res = await window.api.analyzeImport([item.path], key)
    if (res.ok && res.items[0]) setDraft(res.items[0].draft)
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      if (updating && item.updatesToolId) {
        const upd = await window.api.updateToolFiles({ path: item.path, toolId: item.updatesToolId })
        if (upd.ok) {
          toast.success(`${upd.manifest.name} updated (${upd.changed === 1 ? '1 file' : `${upd.changed} files`} changed)`)
          next(true)
        } else {
          setError(upd.details?.length ? `${upd.error} ${upd.details.join('; ')}` : upd.error)
        }
        return
      }
      const overrides = { name, id, description, version }
      const res =
        mode === 'import'
          ? await window.api.importTool({ path: item.path, kindKey, overrides })
          : await window.api.generateManifest({ path: item.path, kindKey, overrides })
      if (res.ok) {
        toast.success(
          mode === 'import'
            ? res.installed
              ? `${res.manifest.name} added and installed`
              : `${res.manifest.name} added to your workspace`
            : `${res.manifest.name} is ready`
        )
        if (mode === 'import' && res.installed === false && res.installNote) toast.message(res.installNote)
        next(true)
      } else {
        setError(res.details?.length ? `${res.error} ${res.details.join('; ')}` : res.error)
      }
    } finally {
      setBusy(false)
    }
  }

  const Icon = item.isZip ? Archive : item.isFile ? FileText : FolderOpen
  const needsKind = !item.alreadyManaged && !kindKey
  const kind = getKind(kindKey ?? '')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={() => onClose(added > 0)}>
      <div
        className="w-full max-w-md max-h-[90vh] flex flex-col rounded-xl bg-[#111] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h2 className="text-sm font-semibold text-white">
            {updating ? `Update ${item.updatesToolName}` : mode === 'import' ? 'Add tool' : 'Set up tool'}
            {items.length > 1 && <span className="ml-2 text-xs font-normal text-white/40">{index + 1} of {items.length}</span>}
          </h2>
          <button onClick={() => onClose(added > 0)} className="text-white/40 hover:text-white/80">
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4 overflow-y-auto">
          <div className="flex items-start gap-2.5 rounded-lg bg-white/[0.04] border border-white/[0.06] px-3 py-2.5">
            <Icon size={14} className="text-white/40 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs text-white/80 truncate" title={item.path}>{item.path.split(/[\\/]/).pop()}</p>
              <p className="text-[10px] text-white/30 truncate" title={item.path}>{item.path}</p>
              {mode === 'in-place' && item.isFile && (
                <p className="text-[10px] text-amber-300/70 mt-1">This file will be moved into its own folder.</p>
              )}
              {mode === 'import' && <p className="text-[10px] text-white/30 mt-1">The original is copied, never moved or changed.</p>}
            </div>
          </div>

          {updating ? (
            <div className="space-y-1.5">
              <p className="text-xs text-white/80">
                {item.changedFiles === undefined
                  ? 'This matches a tool in your workspace.'
                  : item.changedFiles === 0
                    ? 'No files differ from the current tool.'
                    : `${item.changedFiles === 1 ? '1 file' : `${item.changedFiles} files`} changed.`}
              </p>
              <p className="text-[10px] text-white/35">
                The tool keeps its id and version. Files that are not in this drop stay as they are.
              </p>
              {item.isFile && !item.isZip && (
                <button onClick={() => setAsNew(true)} className="text-[10px] text-blue-300 hover:text-blue-200">
                  Add as a new tool instead
                </button>
              )}
            </div>
          ) : item.alreadyManaged ? (
            <p className="text-xs text-white/60">This already has a manifest. It will be copied as it is.</p>
          ) : (
            <>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-white/40">Detected</span>
                  {kind ? (
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] ${CONFIDENCE_STYLE[draft.confidence]}`}>
                      {kind.hostLabel} · {kind.label} · {draft.confidence}
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded border text-[10px] bg-red-500/15 text-red-300 border-red-500/25">
                      Not sure what this is
                    </span>
                  )}
                  <button
                    onClick={() => setPickHost((v) => !v)}
                    className="ml-auto flex items-center gap-1 text-[10px] text-blue-300 hover:text-blue-200"
                  >
                    Change <ChevronDown size={10} />
                  </button>
                </div>
                <ul className="mt-1.5 space-y-0.5">
                  {draft.reasons.map((r) => (
                    <li key={r} className="text-[10px] text-white/35">• {r}</li>
                  ))}
                </ul>
              </div>

              {pickHost && (
                <div className="space-y-2 rounded-lg border border-white/10 p-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {hosts.map((h) => (
                      <button
                        key={h.id}
                        onClick={() => setHostId(h.id)}
                        className={`px-2 py-1 rounded-md border text-[11px] transition-colors ${
                          hostId === h.id
                            ? 'bg-blue-500/20 border-blue-500/40 text-blue-200'
                            : 'bg-white/[0.04] border-white/10 text-white/50 hover:bg-white/[0.08]'
                        }`}
                      >
                        {h.label}
                      </button>
                    ))}
                  </div>
                  <div className="space-y-1">
                    {kinds.map((k) => (
                      <button
                        key={k.key}
                        onClick={() => chooseKind(k.key)}
                        className={`w-full text-left rounded-md border px-2.5 py-1.5 transition-colors ${
                          kindKey === k.key ? 'bg-blue-500/15 border-blue-500/40' : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]'
                        }`}
                      >
                        <p className="text-[11px] text-white/80">{k.label}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <Field label="Name" value={name} onChange={setName} />
              <Field label="Id" value={id} onChange={setId} mono />
              <Field label="Description" value={description} onChange={setDescription} />
              <Field label="Version" value={version} onChange={setVersion} mono />
            </>
          )}

          {error && <p className="text-xs text-red-400">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-white/10">
          {items.length > 1 && (
            <button onClick={() => next(false)} disabled={busy} className="px-3 py-2 rounded-lg text-xs text-white/50 hover:text-white/80">
              Skip
            </button>
          )}
          <button
            onClick={submit}
            disabled={busy || (updating ? item.changedFiles === 0 : needsKind || (!item.alreadyManaged && (!name.trim() || !id.trim())))}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 disabled:opacity-40"
          >
            {busy && <Loader2 size={12} className="animate-spin" />}
            {updating ? 'Replace' : mode === 'import' ? 'Add to workspace' : 'Generate manifest'}
          </button>
        </div>
      </div>
    </div>
  )
}

function Field({ label, value, onChange, mono }: { label: string; value: string; onChange: (v: string) => void; mono?: boolean }) {
  return (
    <div>
      <label className="text-[11px] text-white/40">{label}</label>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`mt-1 w-full rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-blue-400/50 ${
          mono ? 'font-mono' : ''
        }`}
      />
    </div>
  )
}

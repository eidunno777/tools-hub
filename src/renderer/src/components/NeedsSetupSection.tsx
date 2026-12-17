import { useState } from 'react'
import { Wand2, EyeOff, FileText, FolderOpen, Archive, Loader2, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import type { GenerateAllModes, ImportMode, PlanGenerateAllResponse, UnmanagedItem } from '../../../shared/authoring-types'

interface Props {
  items: UnmanagedItem[]
  onGenerate: (item: UnmanagedItem) => void
  /** Called after Generate all / Ignore so the caller can reload. */
  onChanged: () => void
}

type Plan = Extract<PlanGenerateAllResponse, { ok: true }>

const DOT = { high: 'bg-emerald-400', medium: 'bg-amber-400', low: 'bg-red-400' } as const

const fileName = (p: string): string => p.split(/[\\/]/).pop() ?? p

export function NeedsSetupSection({ items, onGenerate, onChanged }: Props) {
  const [busyAll, setBusyAll] = useState(false)
  const [busyPath, setBusyPath] = useState<string | null>(null)
  const [modes, setModes] = useState<GenerateAllModes>({})
  const [plan, setPlan] = useState<Plan | null>(null)
  if (items.length === 0) return null

  const modeOf = (item: UnmanagedItem): ImportMode => ((item.looseCount ?? 0) >= 2 && modes[item.path] === 'split' ? 'split' : 'package')

  const previewAll = async () => {
    setBusyAll(true)
    try {
      const res = await window.api.planGenerateAll(modes)
      if (!res.ok) toast.error(res.error)
      else if (res.manifests.length === 0) toast.message('Nothing here can be set up automatically. Open each item to choose its app.')
      else setPlan(res)
    } finally {
      setBusyAll(false)
    }
  }

  const confirmAll = async () => {
    setBusyAll(true)
    try {
      const res = await window.api.generateAllManifests(modes)
      if (res.ok) {
        toast.success(
          `Set up ${res.generated} tool${res.generated === 1 ? '' : 's'}` +
            (res.needsReview ? `. ${res.needsReview} need${res.needsReview === 1 ? 's' : ''} a quick look.` : '')
        )
      } else {
        toast.error(res.error)
      }
      setPlan(null)
      onChanged()
    } finally {
      setBusyAll(false)
    }
  }

  const split = async (item: UnmanagedItem) => {
    setBusyPath(item.path)
    try {
      const res = await window.api.importBatch({ placement: 'in-place', items: [{ path: item.path, mode: 'split' }] })
      if (!res.ok) toast.error(res.error)
      else if (res.added.length > 0) toast.success(`Split ${item.name} into ${res.added.length} tools`)
      else toast.error(res.errors[0]?.message ?? res.skipped[0]?.message ?? 'Nothing was split.')
      onChanged()
    } finally {
      setBusyPath(null)
    }
  }

  const ignore = async (item: UnmanagedItem) => {
    const res = await window.api.ignoreUnmanaged(item.path)
    if (res.ok) toast.success(`Hiding ${item.name}. It is listed in .hubignore, so anyone using this folder skips it too.`)
    else toast.error(res.error)
    onChanged()
  }

  return (
    <section className="mt-4 rounded-xl border border-amber-500/20 bg-amber-500/[0.04]">
      <div className="flex items-center gap-2 px-4 py-3">
        <Sparkles size={13} className="text-amber-300/80" />
        <h2 className="text-[13px] font-semibold text-amber-200/90">
          Needs setup ({items.length})
        </h2>
        <p className="text-[11px] text-white/35 hidden sm:block">Found in your folders, but no manifest yet.</p>
        <button
          onClick={previewAll}
          disabled={busyAll}
          className="ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/25 text-[11px] text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
        >
          {busyAll ? <Loader2 size={11} className="animate-spin" /> : <Wand2 size={11} />}
          Generate all…
        </button>
      </div>
      <div className="divide-y divide-white/[0.05] border-t border-white/[0.05]">
        {items.map((item) => {
          const kind = item.draft.kindKey
          const mode = modeOf(item)
          const Icon = item.isZip ? Archive : item.isFile ? FileText : FolderOpen
          return (
            <div key={item.path} className="flex items-center gap-3 px-4 py-2.5">
              <Icon size={14} className="text-white/30 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-white/80 truncate">{item.name}</p>
                <p className="flex items-center gap-1.5 text-[10px] text-white/35 truncate" title={item.draft.reasons.join('\n')}>
                  <span className={`inline-block w-1.5 h-1.5 rounded-full ${DOT[item.draft.confidence]}`} />
                  {item.draft.reasons[0] ?? 'Unknown'} · {item.sourceLabel}
                </p>
              </div>
              {(item.looseCount ?? 0) >= 2 && (
                <div className="flex rounded-md border border-white/10 overflow-hidden shrink-0">
                  {(['package', 'split'] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setModes((prev) => ({ ...prev, [item.path]: m }))}
                      title={m === 'package' ? 'Keep the scripts together as one tool. Nothing moves.' : 'One tool per script. Each file moves into its own folder.'}
                      className={`px-2 py-0.5 text-[10px] ${
                        mode === m ? 'bg-blue-500/25 text-blue-200' : 'bg-white/[0.03] text-white/45 hover:bg-white/[0.08]'
                      }`}
                    >
                      {m === 'package' ? 'One package' : `Split (${item.looseCount})`}
                    </button>
                  ))}
                </div>
              )}
              {mode === 'split' ? (
                <button
                  onClick={() => split(item)}
                  disabled={busyPath === item.path}
                  title="Moves each script into its own folder and writes a manifest for each"
                  className="px-2.5 py-1 rounded-md bg-blue-500/15 border border-blue-500/25 text-[11px] text-blue-300 hover:bg-blue-500/25 disabled:opacity-50"
                >
                  Split into tools
                </button>
              ) : (
                <button
                  onClick={() => onGenerate(item)}
                  disabled={!kind}
                  title={kind ? 'Review and generate the manifest' : 'Open to choose the host app'}
                  className="px-2.5 py-1 rounded-md bg-blue-500/15 border border-blue-500/25 text-[11px] text-blue-300 hover:bg-blue-500/25"
                >
                  Generate manifest
                </button>
              )}
              <button
                onClick={() => ignore(item)}
                className="p-1.5 rounded-md text-white/30 hover:text-white/70 hover:bg-white/10"
                title="Hide it. Adds it to .hubignore in that folder, so teammates skip it too."
                aria-label={`Hide ${item.name}`}
              >
                <EyeOff size={13} />
              </button>
            </div>
          )
        })}
      </div>

      {plan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={() => !busyAll && setPlan(null)}>
          <div
            className="w-full max-w-md max-h-[90vh] flex flex-col rounded-xl bg-[#111] border border-white/10 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
              <h2 className="text-sm font-semibold text-white">
                Set up {plan.manifests.length} tool{plan.manifests.length === 1 ? '' : 's'}?
              </h2>
              <button onClick={() => setPlan(null)} disabled={busyAll} className="text-white/40 hover:text-white/80">
                <X size={16} />
              </button>
            </div>
            <div className="px-5 py-4 space-y-3 overflow-y-auto text-xs">
              <p className="text-white/70">A tool.manifest.json is written for each of these:</p>
              <ul className="max-h-40 overflow-y-auto space-y-0.5 text-[11px] text-white/60">
                {plan.manifests.map((m) => (
                  <li key={m.path} className="truncate" title={m.path}>
                    {m.name} <span className="text-white/30">· {m.sourceLabel}</span>
                  </li>
                ))}
              </ul>
              {plan.moves.length > 0 && (
                <div>
                  <p className="text-amber-300/90">
                    {plan.moves.length} file{plan.moves.length === 1 ? '' : 's'} will move into their own folder:
                  </p>
                  <ul className="mt-1 max-h-32 overflow-y-auto space-y-0.5 text-[11px] text-white/50">
                    {plan.moves.map((p) => (
                      <li key={p} className="truncate" title={p}>{fileName(p)}</li>
                    ))}
                  </ul>
                </div>
              )}
              {plan.sharedSources.length > 0 && (
                <p className="rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-200/90">
                  This writes into team library{plan.sharedSources.length === 1 ? '' : 's'} ({plan.sharedSources.join(', ')}).
                  Teammates will see the new manifests and any moved files.
                </p>
              )}
              {plan.needsReview > 0 && (
                <p className="text-[11px] text-white/40">
                  {plan.needsReview} other item{plan.needsReview === 1 ? '' : 's'} stay in the list: the app could not be identified for sure.
                </p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-white/10">
              <button onClick={() => setPlan(null)} disabled={busyAll} className="px-3 py-2 rounded-lg text-xs text-white/50 hover:text-white/80">
                Cancel
              </button>
              <button
                onClick={confirmAll}
                disabled={busyAll}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500/20 border border-amber-500/30 text-xs text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
              >
                {busyAll && <Loader2 size={12} className="animate-spin" />}
                Generate
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

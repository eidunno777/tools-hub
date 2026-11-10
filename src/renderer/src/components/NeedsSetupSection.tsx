import { useState } from 'react'
import { Wand2, EyeOff, FileText, FolderOpen, Loader2, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import type { UnmanagedItem } from '../../../shared/authoring-types'

interface Props {
  items: UnmanagedItem[]
  onGenerate: (item: UnmanagedItem) => void
  /** Called after Generate all / Ignore so the caller can reload. */
  onChanged: () => void
}

const DOT = { high: 'bg-emerald-400', medium: 'bg-amber-400', low: 'bg-red-400' } as const

export function NeedsSetupSection({ items, onGenerate, onChanged }: Props) {
  const [busyAll, setBusyAll] = useState(false)
  if (items.length === 0) return null

  const generateAll = async () => {
    setBusyAll(true)
    try {
      const res = await window.api.generateAllManifests()
      if (res.ok) {
        toast.success(
          `Set up ${res.generated} tool${res.generated === 1 ? '' : 's'}` +
            (res.needsReview ? `. ${res.needsReview} need${res.needsReview === 1 ? 's' : ''} a quick look.` : '')
        )
      } else {
        toast.error(res.error)
      }
      onChanged()
    } finally {
      setBusyAll(false)
    }
  }

  const ignore = async (item: UnmanagedItem) => {
    const res = await window.api.ignoreUnmanaged(item.path)
    if (res.ok) toast.success(`Ignoring ${item.name} (added to .hubignore)`)
    else toast.error(res.error)
    onChanged()
  }

  return (
    <section className="mt-4 rounded-xl border border-amber-500/20 bg-amber-500/[0.04]">
      <div className="flex items-center gap-2 px-4 py-3">
        <Sparkles size={13} className="text-amber-300/80" />
        <h2 className="text-xs font-semibold text-amber-200/90 uppercase tracking-wider">
          Needs setup ({items.length})
        </h2>
        <p className="text-[11px] text-white/35 hidden sm:block">Found in your folders, but no manifest yet.</p>
        <button
          onClick={generateAll}
          disabled={busyAll}
          className="ml-auto flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/25 text-[11px] text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
        >
          {busyAll ? <Loader2 size={11} className="animate-spin" /> : <Wand2 size={11} />}
          Generate all
        </button>
      </div>
      <div className="divide-y divide-white/[0.05] border-t border-white/[0.05]">
        {items.map((item) => {
          const kind = item.draft.kindKey
          return (
            <div key={item.path} className="flex items-center gap-3 px-4 py-2.5">
              {item.isFile ? <FileText size={14} className="text-white/30 shrink-0" /> : <FolderOpen size={14} className="text-white/30 shrink-0" />}
              <div className="min-w-0 flex-1">
                <p className="text-xs text-white/80 truncate">{item.name}</p>
                <p className="flex items-center gap-1.5 text-[10px] text-white/35 truncate" title={item.draft.reasons.join('\n')}>
                  <span className={`inline-block w-1.5 h-1.5 rounded-full ${DOT[item.draft.confidence]}`} />
                  {item.draft.reasons[0] ?? 'Unknown'} · {item.sourceLabel}
                </p>
              </div>
              <button
                onClick={() => onGenerate(item)}
                disabled={!kind}
                title={kind ? 'Review and generate the manifest' : 'Open to choose the host app'}
                className="px-2.5 py-1 rounded-md bg-blue-500/15 border border-blue-500/25 text-[11px] text-blue-300 hover:bg-blue-500/25"
              >
                Generate manifest
              </button>
              <button
                onClick={() => ignore(item)}
                className="p-1.5 rounded-md text-white/30 hover:text-white/70 hover:bg-white/10"
                title="Ignore (adds it to .hubignore so teammates skip it too)"
              >
                <EyeOff size={13} />
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}

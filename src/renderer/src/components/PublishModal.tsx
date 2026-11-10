import { useEffect, useState } from 'react'
import { Loader2, X, Upload, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import type { ToolManifest } from '../../../shared/types'
import type { BumpKind } from '../../../shared/authoring-types'
import { bumpSemver } from '../../../shared/semver'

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
  const [bump, setBump] = useState<BumpKind>('patch')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ code: string; message: string; details?: string[] } | null>(null)
  const [diff, setDiff] = useState<{ published: boolean; added: string[]; removed: string[]; modified: string[] } | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])

  useEffect(() => {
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
        toast.success(`Pulled v${res.version} into your workspace`)
        onClose()
      } else {
        setError({ code: res.code, message: res.error })
      }
    } finally {
      setBusy(false)
    }
  }

  const changes = diff ? diff.added.length + diff.removed.length + diff.modified.length : 0

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={onClose}>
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
                <p>First publish: all files will be copied to the shared folder.</p>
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
              {error.code === 'newer_remote' && (
                <div className="flex gap-2 mt-2">
                  <button onClick={pull} className="text-xs px-2 py-1 rounded bg-white/10 text-white/80 hover:bg-white/20">
                    Pull into workspace
                  </button>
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
            disabled={busy}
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

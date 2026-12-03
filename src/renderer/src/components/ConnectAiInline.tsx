import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import type { McpClientStatus } from '../../../shared/authoring-types'

/** Compact "connect your AI app" list for the setup modal. The full version lives in Settings. */
export function ConnectAiInline() {
  const [clients, setClients] = useState<McpClientStatus[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.api.getMcpStatus().then(setClients).catch(() => setClients([]))
  }, [])

  const connect = async (c: McpClientStatus) => {
    setBusy(c.id)
    setError(null)
    try {
      const [res] = await window.api.connectMcp([c.id])
      if (res && !res.ok) setError(`${c.label}: ${res.error ?? 'could not update config'}`)
      else setNote(`${c.restartHint}${c.usageNote ? ` ${c.usageNote}` : ''}`)
      setClients(await window.api.getMcpStatus())
    } catch {
      setError(`${c.label}: could not update config`)
    }
    setBusy(null)
  }

  if (clients === null) {
    return (
      <div className="flex items-center gap-2 text-white/40 text-xs">
        <Loader2 size={13} className="animate-spin" />
        Looking for AI apps…
      </div>
    )
  }

  const detected = clients.filter((c) => c.detected)
  if (detected.length === 0) {
    return (
      <p className="text-[11px] text-white/40">
        No AI apps found. You can connect one later in Settings, or copy a prompt from New tool.
      </p>
    )
  }

  return (
    <div className="space-y-1.5">
      {detected.map((c) => (
        <div
          key={c.id}
          className="flex items-center gap-3 rounded-lg bg-white/[0.04] border border-white/[0.06] px-4 py-2"
        >
          <p className="flex-1 text-xs text-white/80">{c.label}</p>
          {c.connected && !c.stale ? (
            <span className="flex items-center gap-1 text-[11px] text-emerald-300/80">
              <CheckCircle2 size={12} /> Connected
            </span>
          ) : (
            <button
              onClick={() => connect(c)}
              disabled={busy !== null}
              className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 disabled:opacity-40"
            >
              {busy === c.id && <Loader2 size={11} className="animate-spin" />}
              {c.stale ? 'Update' : 'Connect'}
            </button>
          )}
        </div>
      ))}
      {note && <p className="text-[10px] text-emerald-300/80">{note}</p>}
      {error && <p className="text-[10px] text-red-400">{error}</p>}
    </div>
  )
}

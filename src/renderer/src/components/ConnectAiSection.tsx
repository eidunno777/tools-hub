import { useCallback, useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { McpClientStatus, McpClientId, McpVerifyResult } from '../../../shared/authoring-types'

function statusLine(c: McpClientStatus, verify: McpVerifyResult | 'checking' | null): { text: string; tone: string } {
  if (c.stale) return { text: 'Needs update', tone: 'text-amber-300/80' }
  if (c.connected) {
    if (verify === null || verify === 'checking') return { text: 'Checking…', tone: 'text-white/30' }
    if (verify.ok) return { text: 'Ready', tone: 'text-emerald-300/80' }
    return { text: `Couldn't start: ${verify.error}`, tone: 'text-red-400' }
  }
  return { text: c.detected ? 'Not connected' : 'Not installed', tone: 'text-white/30' }
}

export function ConnectAiSection() {
  const [clients, setClients] = useState<McpClientStatus[]>([])
  const [verify, setVerify] = useState<McpVerifyResult | 'checking' | null>(null)
  const [busy, setBusy] = useState<McpClientId | 'all' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const refresh = useCallback(async () => {
    const list = await window.api.getMcpStatus()
    setClients(list)
    if (list.some((c) => c.connected)) {
      setVerify('checking')
      setVerify(await window.api.verifyMcp())
    } else {
      setVerify(null)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const run = async (key: McpClientId | 'all', fn: () => Promise<Array<{ ok: boolean; label: string; error?: string }>>) => {
    setBusy(key)
    setError(null)
    const failed = (await fn()).filter((r) => !r.ok)
    if (failed.length) setError(failed.map((r) => `${r.label}: ${r.error ?? 'could not update config'}`).join(' · '))
    await refresh()
    setBusy(null)
  }

  const toggle = (c: McpClientStatus) =>
    run(c.id, () => (c.connected ? window.api.disconnectMcp([c.id]) : window.api.connectMcp([c.id])))

  const connectable = clients.filter((c) => c.detected && !c.connected)

  const dismissRestart = async (id: McpClientId) => {
    await window.api.dismissMcpRestart(id)
    setClients(await window.api.getMcpStatus())
  }

  const copySnippet = async () => {
    await navigator.clipboard.writeText(await window.api.getMcpSnippet())
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div>
      <p className="text-[10px] text-white/30 mb-3">
        Let AI agents build and test tools in your workspace. Publishing always asks you first.
      </p>

      <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] divide-y divide-white/[0.06]">
        {clients.map((c) => {
          const s = statusLine(c, verify)
          return (
            <div key={c.id} className="px-3 py-2">
              <div className="flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-xs text-white/70">{c.label}</p>
                  <p className={`text-[10px] ${s.tone}`}>{s.text}</p>
                  {c.usageNote && <p className="text-[10px] text-white/40">{c.usageNote}</p>}
                  {c.connected && c.skill === 'custom' && <p className="text-[10px] text-white/30">Custom skill kept as is.</p>}
                  <p className="text-[10px] text-white/20 truncate" title={c.configPath}>
                    {c.configPath}
                  </p>
                </div>
                <button
                  disabled={busy !== null}
                  onClick={() => toggle(c)}
                  className={`text-xs transition-colors disabled:opacity-40 ${
                    c.connected ? 'text-white/40 hover:text-red-400' : 'text-blue-400 hover:text-blue-300'
                  }`}
                >
                  {c.connected ? 'Disconnect' : c.stale ? 'Update' : 'Connect'}
                </button>
              </div>
              {c.restartNeeded && (
                <div className="mt-2 flex items-start gap-2 rounded-md bg-amber-500/10 border border-amber-500/20 px-2 py-1.5">
                  <p className="flex-1 text-[10px] text-amber-200">Restart needed: {c.restartHint}</p>
                  <button onClick={() => dismissRestart(c.id)} className="text-[10px] text-amber-200/70 hover:text-amber-100">
                    Done
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {connectable.length > 1 && (
        <button
          disabled={busy !== null}
          onClick={() => run('all', () => window.api.connectMcp(connectable.map((c) => c.id)))}
          className="mt-3 text-xs text-blue-400 hover:text-blue-300 disabled:opacity-40"
        >
          Connect all ({connectable.length})
        </button>
      )}

      {error && <p className="mt-2 text-[10px] text-red-400">{error}</p>}

      <button
        onClick={copySnippet}
        className="mt-3 flex items-center gap-1.5 text-xs text-white/40 hover:text-white/70 transition-colors"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
        {copied ? 'Copied' : 'Copy config for other apps'}
      </button>
    </div>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { Bot, Check, Copy, ExternalLink } from 'lucide-react'
import { CopyAiPromptButton } from './CopyAiPromptButton'
import type { McpClientStatus, McpClientId } from '../../../shared/authoring-types'

export function ConnectAiSection() {
  const [clients, setClients] = useState<McpClientStatus[]>([])
  const [busy, setBusy] = useState<McpClientId | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const refresh = useCallback(async () => {
    setClients(await window.api.getMcpStatus())
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const toggle = async (c: McpClientStatus) => {
    setBusy(c.id)
    setError(null)
    const [res] = c.connected ? await window.api.disconnectMcp([c.id]) : await window.api.connectMcp([c.id])
    if (!res.ok) setError(`${res.label}: ${res.error ?? 'could not update config'}`)
    await refresh()
    setBusy(null)
  }

  const copySnippet = async () => {
    await navigator.clipboard.writeText(await window.api.getMcpSnippet())
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <section>
      <div className="flex items-center gap-2 mb-3">
        <Bot size={13} className="text-white/40" />
        <h3 className="text-xs font-semibold text-white/50 uppercase tracking-wider">Connect AI apps</h3>
      </div>
      <p className="text-[10px] text-white/30 mb-3">
        Lets AI assistants create, validate and test tools directly in your workspace. Publishing always asks for
        your confirmation here. Restart the AI app after connecting.
      </p>

      <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] divide-y divide-white/[0.06]">
        {clients.map((c) => (
          <div key={c.id} className="flex items-center gap-3 px-3 py-2">
            <div className="flex-1 min-w-0">
              <p className="text-xs text-white/70">{c.label}</p>
              <p className="text-[10px] text-white/30 truncate">
                {c.connected ? 'Connected' : c.detected ? 'Not connected' : 'Not detected'}
              </p>
            </div>
            <button
              disabled={busy === c.id}
              onClick={() => toggle(c)}
              className={`text-xs transition-colors disabled:opacity-40 ${
                c.connected ? 'text-white/40 hover:text-red-400' : 'text-blue-400 hover:text-blue-300'
              }`}
            >
              {c.connected ? 'Disconnect' : 'Connect'}
            </button>
          </div>
        ))}

        <div className="px-3 py-2 space-y-1.5">
          <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-xs text-white/70">ChatGPT / other chat apps</p>
              <p className="text-[10px] text-white/30">Chat only: copy and drop</p>
            </div>
            <button
              onClick={() => window.api.openUrl('https://chatgpt.com/')}
              className="flex items-center gap-1 text-xs text-white/40 hover:text-white/70 transition-colors"
            >
              Open <ExternalLink size={10} />
            </button>
          </div>
          <ol className="text-[10px] text-white/30 list-decimal pl-4 space-y-0.5">
            <li>Copy the prompt and paste it into ChatGPT.</li>
            <li>Describe your tool and download the .zip it makes.</li>
            <li>Drop the zip onto this window to import it.</li>
          </ol>
          <CopyAiPromptButton subtle />
        </div>
      </div>

      {error && <p className="mt-2 text-[10px] text-red-400">{error}</p>}

      <button
        onClick={copySnippet}
        className="mt-3 flex items-center gap-1.5 text-xs text-white/40 hover:text-white/70 transition-colors"
      >
        {copied ? <Check size={12} /> : <Copy size={12} />}
        {copied ? 'Copied' : 'Copy config for another app'}
      </button>
    </section>
  )
}

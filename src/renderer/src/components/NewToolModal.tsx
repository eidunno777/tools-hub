import { useEffect, useMemo, useState } from 'react'
import { X, Loader2, FolderOpen, Check, Sparkles } from 'lucide-react'
import { kindsForHost, listKindHosts, toKebab } from '../../../shared/tool-kinds'
import type { HubSettings } from '../../../shared/settings-types'
import type { CreateToolResponse, McpClientStatus } from '../../../shared/authoring-types'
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
  // The type is not asked for: the starter uses the host's default kind and the AI picks the right one.
  const kind = useMemo(() => kindsForHost(hostId)[0], [hostId])
  const kindKey = kind?.key ?? ''
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<Created | null>(null)
  const [clients, setClients] = useState<McpClientStatus[]>([])
  const [connecting, setConnecting] = useState<string | null>(null)
  const [justConnected, setJustConnected] = useState<string[]>([])

  useEffect(() => {
    window.api.getSettings().then(setSettings)
    window.api.getMcpStatus().then(setClients)
  }, [])

  const connected = clients.filter((c) => c.connected)
  const connectable = clients.filter((c) => c.detected && !c.connected)

  const connect = async (c: McpClientStatus) => {
    setConnecting(c.id)
    const [res] = await window.api.connectMcp([c.id])
    if (res?.ok) setJustConnected((j) => [...j, c.label])
    else setError(`: ${res?.error ?? 'could not update config'}`)
    setClients(await window.api.getMcpStatus())
    setConnecting(null)
  }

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
          <h2 className="text-sm font-semibold text-white">{created ? 'Starter created' : 'New tool'}</h2>
          <button onClick={onClose} className="text-white/40 hover:text-white/80">
            <X size={16} />
          </button>
        </div>

        {created ? (
          <div className="px-5 py-4 space-y-3 overflow-y-auto">
            <p className="flex items-center gap-2 text-xs text-emerald-300">
              <Check size={13} /> Starter files for {created.manifest.name} are in your workspace.
            </p>
            <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-3 py-2">
              <p className="text-[10px] uppercase tracking-wider text-white/30 mb-1">Files</p>
              {created.files.map((f) => (
                <p key={f} className="text-[11px] text-white/60 font-mono">
                  {f}
                </p>
              ))}
            </div>
            <p className="text-[11px] text-white/40">
              This is a working template, not the finished tool. Edit it, or have your AI build it out.
            </p>
            <p className="text-xs text-white/60">
              <span className="text-white/80">{created.installed ? 'Installed. Try it:' : 'How to test:'}</span>{' '}
              {created.installed ? created.howToTest.replace(/^Install it,?\s*(then\s*)?/i, '') : created.howToTest}
              {created.installNote && <span className="block text-[11px] text-amber-300/70 mt-1">{created.installNote}</span>}
            </p>
            {created.binary && (
              <p className="text-[11px] text-amber-300/70">
                This tool type needs a binary file. Drop it into the folder to finish the tool.
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                onClick={() => window.api.openToolFolder(created.manifest.id)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] text-xs text-white/70 hover:bg-white/10"
              >
                <FolderOpen size={12} /> Open folder
              </button>
              <CopyAiPromptButton hostId={hostId} toolName={created.manifest.name} description={description} agent={connected.length > 0} label="Copy prompt to build it out" />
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
              <label className="text-[11px] text-white/40">What should it do? (optional)</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Rename selected layers with a prefix"
                className="mt-1.5 w-full rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-1.5 text-xs text-white placeholder:text-white/25 focus:outline-none focus:border-blue-400/50"
              />
            </div>

            <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-3 py-2.5 space-y-2">
              <p className="text-[11px] font-semibold text-white/70">Build it with AI</p>
              {connected.length > 0 ? (
                <>
                  <p className="text-[10px] text-white/40">
                    Connected: {connected.map((c) => c.label).join(', ')}. Paste the prompt into one of them and it builds,
                    checks and installs the tool for you.
                  </p>
                  <CopyAiPromptButton hostId={hostId} toolName={name} description={description} subtle label="Using ChatGPT or Claude.ai instead? Copy chat prompt" />
                </>
              ) : (
                <>
                  <p className="text-[10px] text-white/40">
                    Paste the prompt into ChatGPT or Claude.ai, then drop the zip it gives you onto Tools Hub. It installs
                    automatically.
                  </p>
                  {connectable.length > 0 && (
                    <div className="pt-1">
                      <p className="text-[10px] text-white/40 mb-1.5">Skip the copy and paste: connect an AI app so it builds and installs directly.</p>
                      <div className="flex flex-wrap gap-2">
                        {connectable.map((c) => (
                          <button
                            key={c.id}
                            onClick={() => connect(c)}
                            disabled={connecting === c.id}
                            className="px-2.5 py-1 rounded-md border border-white/10 bg-white/[0.04] text-xs text-blue-300 hover:bg-white/[0.08] disabled:opacity-40"
                          >
                            Connect {c.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
              {justConnected.length > 0 && (
                <p className="text-[10px] text-emerald-300/80">Connected {justConnected.join(', ')}. Restart it to pick up Tools Hub.</p>
              )}
            </div>

            {error && <p className="text-xs text-red-400">{error}</p>}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-white/10">
          {created ? (
            <span />
          ) : (
            <button
              onClick={create}
              disabled={busy || !name.trim() || noWorkspace || !kind}
              title={kind ? `Writes a ${kind.label} template into your workspace` : undefined}
              className="flex items-center gap-1.5 text-xs text-white/40 hover:text-white/70 transition-colors disabled:opacity-40"
            >
              {busy && <Loader2 size={12} className="animate-spin" />}
              Just create starter files
            </button>
          )}
          {created ? (
            <button onClick={onClose} className="px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30">
              Done
            </button>
          ) : (
            <CopyAiPromptButton
              hostId={hostId}
              toolName={name}
              description={description}
              agent={connected.length > 0}
              primary
              icon={<Sparkles size={12} />}
              label="Copy prompt"
            />
          )}
        </div>      </div>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { X, FolderOpen, Sparkles } from 'lucide-react'
import { listKindHosts } from '../../../shared/tool-kinds'
import type { HubSettings } from '../../../shared/settings-types'
import type { McpClientStatus } from '../../../shared/authoring-types'
import { CopyAiPromptButton } from './CopyAiPromptButton'

interface Props {
  onClose: () => void
}

const INPUT =
  'mt-1.5 w-full rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-1.5 text-xs text-white placeholder:text-white/25 focus:outline-none focus:border-blue-400/50'

export function NewToolModal({ onClose }: Props) {
  const hosts = useMemo(() => listKindHosts(), [])
  const [settings, setSettings] = useState<HubSettings | null>(null)
  const [clients, setClients] = useState<McpClientStatus[]>([])
  const [hostId, setHostId] = useState(hosts[0]?.id ?? '')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [connecting, setConnecting] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  // A click only counts as "outside" if it also *started* on the backdrop. Dragging to select text
  // and releasing over the backdrop fires a click on it, which used to close the dialog.
  const pressStartedOnBackdrop = useRef(false)

  const dirty = name.trim() !== '' || description.trim() !== ''
  const requestClose = () => (dirty ? setConfirmDiscard(true) : onClose())

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (confirmDiscard) setConfirmDiscard(false)
      else requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    window.api.getSettings().then(setSettings)
    window.api.getMcpStatus().then(setClients)
  }, [])

  const connected = clients.filter((c) => c.connected)
  const connectable = clients.filter((c) => c.detected && !c.connected)
  const noWorkspace = settings !== null && !settings.workspacePath

  const chooseWorkspace = async () => {
    const path = await window.api.openFolderDialog()
    if (!path || !settings) return
    setSettings(await window.api.setSettings({ ...settings, workspacePath: path }))
  }

  const connect = async (targets: McpClientStatus[], key: string) => {
    setConnecting(key)
    const results = await window.api.connectMcp(targets.map((t) => t.id))
    const failed = results.filter((r) => !r.ok)
    const okTargets = targets.filter((t) => results.find((r) => r.id === t.id)?.ok)
    setNote(
      failed.length
        ? failed.map((r) => `${r.label}: ${r.error ?? 'could not update config'}`).join(' · ')
        : okTargets.map((t) => `${t.label}: ${t.restartHint}${t.usageNote ? ` ${t.usageNote}` : ''}`).join(' ')
    )
    setClients(await window.api.getMcpStatus())
    setConnecting(null)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
      onMouseDown={(e) => { pressStartedOnBackdrop.current = e.target === e.currentTarget }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressStartedOnBackdrop.current) requestClose()
        pressStartedOnBackdrop.current = false
      }}
    >
      <div
        className="relative w-full max-w-md max-h-[90vh] flex flex-col rounded-xl bg-[#111] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h2 className="text-sm font-semibold text-white">New tool</h2>
          <button onClick={requestClose} className="text-white/40 hover:text-white/80">
            <X size={16} />
          </button>
        </div>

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
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="My Awesome Tool" className={INPUT} />
          </div>

          <div>
            <label className="text-[11px] text-white/40">What should it do?</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="e.g. Rename selected layers with a prefix"
              className={`${INPUT} resize-none`}
            />
          </div>

          <div className="text-[10px] text-white/35 space-y-1.5">
            <p>
              {connected.length > 0
                ? `Paste the prompt into ${connected.map((c) => c.label).join(', ')}. It builds the tool in your workspace and installs it.`
                : 'Paste the prompt into any AI app. If it gives you a zip, drop it onto Tools Hub and it installs automatically.'}
            </p>
            {connectable.length > 0 && (
              <p>
                Skip the zip:{' '}
                {connectable.map((c, i) => (
                  <span key={c.id}>
                    {i > 0 && ' · '}
                    <button
                      onClick={() => connect([c], c.id)}
                      disabled={connecting !== null}
                      className="text-blue-300 hover:text-blue-200 disabled:opacity-40"
                    >
                      connect {c.label}
                    </button>
                  </span>
                ))}
                {connectable.length > 1 && (
                  <>
                    {' · '}
                    <button
                      onClick={() => connect(connectable, 'all')}
                      disabled={connecting !== null}
                      className="text-blue-300 hover:text-blue-200 disabled:opacity-40"
                    >
                      connect all
                    </button>
                  </>
                )}
              </p>
            )}
            {note && <p className="text-emerald-300/80">{note}</p>}
          </div>
        </div>

        <div className="flex justify-end px-5 py-3 border-t border-white/10">
          <CopyAiPromptButton
            hostId={hostId}
            toolName={name}
            description={description}
            primary
            disabled={!name.trim()}
            icon={<Sparkles size={12} />}
            label="Copy prompt"
            onCopied={onClose}
          />
        </div>

        {confirmDiscard && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60 px-6">
            <div role="alertdialog" className="w-full max-w-xs rounded-lg bg-[#1a1a1a] border border-white/10 p-4 shadow-2xl">
              <p className="text-sm font-medium text-white">Discard this tool?</p>
              <p className="mt-1 text-xs text-white/50">You've started filling this in. Closing now loses it.</p>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  autoFocus
                  onClick={() => setConfirmDiscard(false)}
                  className="px-3 py-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-xs text-white"
                >
                  Keep editing
                </button>
                <button
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-md bg-red-500/20 border border-red-500/30 hover:bg-red-500/30 text-xs text-red-300"
                >
                  Discard tool
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

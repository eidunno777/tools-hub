import { useEffect, useRef, useState } from 'react'
import { X, Sparkles, Loader2, Check } from 'lucide-react'
import { toast } from 'sonner'
import { buildEditPrompt } from '../../../shared/ai-spec'
import type { EditContextResponse, EditChangesResponse, McpClientStatus } from '../../../shared/authoring-types'

type EditContext = Extract<EditContextResponse, { ok: true }>
type Changes = Extract<EditChangesResponse, { ok: true }>

interface Props {
  toolId: string
  toolName: string
  /** Live-linked into the host, so edits show up without reinstalling. */
  linked: boolean
  /** A team library exists, so Publish is meaningful. */
  canPublish: boolean
  onReinstall: () => void
  onClose: () => void
}

export function EditToolModal({ toolId, toolName, linked, canPublish, onReinstall, onClose }: Props) {
  const [ctx, setCtx] = useState<EditContext | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [clients, setClients] = useState<McpClientStatus[]>([])
  const [request, setRequest] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [reinstalled, setReinstalled] = useState(false)
  // Undo point saved when the prompt was copied (or files were dropped); the change list is measured against it.
  const [snapshotId, setSnapshotId] = useState<string | null>(null)
  const [changes, setChanges] = useState<Changes | null>(null)
  const [dropped, setDropped] = useState(false)
  const [undone, setUndone] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  // Only a click that also started on the backdrop closes the sheet (see NewToolModal).
  const pressStartedOnBackdrop = useRef(false)

  useEffect(() => {
    window.api.getEditContext(toolId).then((res) => (res.ok ? setCtx(res) : setLoadError(res.error)))
    window.api.getMcpStatus().then(setClients)
  }, [toolId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // The AI edits files directly, so look for changes while the sheet is open.
  useEffect(() => {
    if (!snapshotId || undone) return
    let alive = true
    const check = () => window.api.getEditChanges(toolId, snapshotId).then((r) => alive && r.ok && setChanges(r))
    void check()
    const t = setInterval(check, 2500)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [toolId, snapshotId, undone])

  const connected = clients.filter((c) => c.connected)
  const isLinked = linked || !!ctx?.liveLinked

  const copy = async () => {
    if (!ctx) return
    setBusy(true)
    try {
      let tool = ctx
      if (ctx.needsCopy) {
        const res = await window.api.makeEditableCopy(toolId)
        if (!res.ok) {
          toast.error(res.error)
          return
        }
        tool = res
        setCtx(res)
      }
      const begun = await window.api.beginEdit(tool.toolId)
      if (!begun.ok) {
        toast.error(begun.error)
        return
      }
      setSnapshotId(begun.snapshotId)
      setUndone(false)
      await navigator.clipboard.writeText(
        buildEditPrompt({
          toolName: tool.name,
          toolId: tool.toolId,
          version: tool.version,
          hostLabel: tool.hostLabel,
          kindLabel: tool.kindLabel,
          toolDir: tool.toolDir,
          files: tool.files,
          request,
        })
      )
      toast.success('Prompt copied. Paste it into your AI app.')
      setCopied(true)
    } catch {
      toast.error('Could not copy to the clipboard')
    } finally {
      setBusy(false)
    }
  }

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')

  // Files or a zip dropped here update this tool, no manifest needed. The window-level import drop zone is bypassed.
  const onDrop = async (e: React.DragEvent) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const paths = Array.from(e.dataTransfer.files).map((f) => window.api.getPathForFile(f)).filter(Boolean)
    if (!ctx || paths.length === 0 || busy) return
    setBusy(true)
    try {
      let id = ctx.toolId
      if (ctx.needsCopy) {
        const copy = await window.api.makeEditableCopy(toolId)
        if (!copy.ok) return void toast.error(copy.error)
        setCtx(copy)
        id = copy.toolId
      }
      // One undo point for the whole drop, taken before the first file lands (kept across later drops).
      let snap = snapshotId
      if (!snap) {
        const begun = await window.api.beginEdit(id)
        if (!begun.ok) return void toast.error(begun.error)
        snap = begun.snapshotId
        setSnapshotId(snap)
      }
      for (const path of paths) {
        const res = await window.api.updateToolFiles({ path, toolId: id })
        if (!res.ok) {
          toast.error(res.error)
          break
        }
      }
      setUndone(false)
      setDropped(true)
      const r = await window.api.getEditChanges(id, snap)
      if (r.ok) setChanges(r)
    } finally {
      setBusy(false)
    }
  }

  const undo = async () => {
    setBusy(true)
    try {
      const res = await window.api.undoEdit(toolId, snapshotId ?? undefined)
      if (!res.ok) return void toast.error(res.error)
      setUndone(true)
      setChanges(null)
      toast.success('Went back to how the tool was before this edit.')
    } finally {
      setBusy(false)
    }
  }

  const changeCount = changes ? changes.added.length + changes.removed.length + changes.modified.length : 0

  const reinstall = () => {
    setReinstalled(true)
    onReinstall()
  }

  const subtitle = ctx
    ? [`${ctx.hostLabel}${ctx.kindLabel ? ` ${ctx.kindLabel.toLowerCase()}` : ''}`, `v${ctx.version}`, ctx.sourceLabel].join(' - ')
    : ''

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
      onMouseDown={(e) => { pressStartedOnBackdrop.current = e.target === e.currentTarget }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressStartedOnBackdrop.current) onClose()
        pressStartedOnBackdrop.current = false
      }}
      onDragEnter={(e) => { if (hasFiles(e)) { e.preventDefault(); e.stopPropagation(); setDragOver(true) } }}
      onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); e.stopPropagation() } }}
      onDragLeave={(e) => { if (hasFiles(e)) { e.stopPropagation(); if (e.target === e.currentTarget) setDragOver(false) } }}
      onDrop={onDrop}
    >
      <div
        className={`relative w-full max-w-md max-h-[90vh] flex flex-col rounded-xl bg-[#111] border shadow-2xl overflow-hidden ${dragOver ? 'border-blue-400/60' : 'border-white/10'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-white/10">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">Edit {ctx?.name ?? toolName}</h2>
            {subtitle && <p className="mt-0.5 text-[11px] text-white/40 truncate">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="text-white/40 hover:text-white/80" aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4 overflow-y-auto">
          {loadError ? (
            <p className="text-xs text-red-400">{loadError}</p>
          ) : !ctx ? (
            <div className="flex items-center gap-2 text-xs text-white/40">
              <Loader2 size={12} className="animate-spin" /> Reading the tool...
            </div>
          ) : copied || dropped ? (
            <div className="space-y-3">
              <p className="text-xs text-white/70">{copied ? "Prompt copied. What's next:" : 'Files applied. What\'s next:'}</p>
              <ol className="space-y-2.5 text-xs text-white/60 list-decimal list-inside marker:text-white/30">
                {copied && <li>Paste it into your AI app.</li>}
                <li>
                  {isLinked ? (
                    <>Try it in {ctx.hostLabel}. Changes show up live.</>
                  ) : (
                    <>
                      Reinstall to try it.{' '}
                      <button
                        onClick={reinstall}
                        disabled={reinstalled}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-[11px] text-white/80 hover:bg-white/10 disabled:opacity-50"
                      >
                        {reinstalled ? <Check size={10} /> : null}
                        {reinstalled ? 'Reinstalling' : 'Reinstall'}
                      </button>
                    </>
                  )}
                </li>
                {canPublish && <li>When you're happy, click <span className="text-white/80">Publish</span> on the card.</li>}
              </ol>
              <div className="rounded-md bg-white/[0.04] border border-white/10 px-3 py-2 space-y-1.5">
                {undone ? (
                  <p className="text-[11px] text-white/60">Went back to how the tool was before this edit.</p>
                ) : changeCount === 0 ? (
                  <p className="text-[11px] text-white/40">No changes yet. Waiting for your AI to edit the files.</p>
                ) : (
                  <>
                    <p className="text-[11px] text-white/70">
                      {changeCount} {changeCount === 1 ? 'file' : 'files'} changed
                    </p>
                    <ul className="max-h-28 overflow-y-auto space-y-0.5 text-[11px] font-mono">
                      {changes!.added.map((f) => <li key={`a${f}`} className="text-emerald-300/80 truncate">+ {f}</li>)}
                      {changes!.modified.map((f) => <li key={`m${f}`} className="text-amber-200/80 truncate">~ {f}</li>)}
                      {changes!.removed.map((f) => <li key={`r${f}`} className="text-red-300/80 truncate">- {f}</li>)}
                    </ul>
                    <button
                      onClick={undo}
                      disabled={busy}
                      className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-[11px] text-white/80 hover:bg-white/10 disabled:opacity-50"
                    >
                      Undo
                    </button>
                  </>
                )}
              </div>
              <p className="text-[10px] text-white/35">
                If your AI replies with files or a zip instead of editing them, drop them here. The tool updates in place.
              </p>
            </div>
          ) : (
            <>
              <div>
                <label className="text-[11px] text-white/40">What should change?</label>
                <textarea
                  autoFocus
                  value={request}
                  onChange={(e) => setRequest(e.target.value)}
                  rows={4}
                  placeholder="e.g. It crashes when no layers are selected"
                  className="mt-1.5 w-full resize-none rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-1.5 text-xs text-white placeholder:text-white/25 focus:outline-none focus:border-blue-400/50"
                />
              </div>
              {ctx.needsCopy && (
                <p className="text-[11px] text-amber-200/80">
                  This tool comes from {ctx.sourceLabel}. Tools Hub will make your own editable copy.
                </p>
              )}
              <p className="text-[10px] text-white/35">
                {connected.length > 0
                  ? `Paste the prompt into ${connected.map((c) => c.label).join(', ')}. It edits the tool in place.`
                  : 'Paste the prompt into any AI app. If it gives you files or a zip, drop them here and the tool updates.'}
              </p>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-white/10">
          {copied || dropped ? (
            <button onClick={onClose} className="px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs text-white">
              Done
            </button>
          ) : (
            <button
              onClick={copy}
              disabled={!ctx || busy || !request.trim()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 disabled:opacity-40"
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              {ctx?.needsCopy ? 'Copy & edit' : 'Copy prompt'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

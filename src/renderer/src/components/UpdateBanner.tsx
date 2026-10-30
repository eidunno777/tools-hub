import { useState, useEffect } from 'react'
import { Download, X, ExternalLink, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react'

interface UpdateInfo {
  version: string
  downloadUrl: string
  releaseUrl: string
}

type Phase = 'idle' | 'checking' | 'available' | 'downloading' | 'done' | 'error'

export function UpdateBanner() {
  const [phase, setPhase] = useState<Phase>('checking')
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    window.api.checkAppUpdate().then((info) => {
      if (info) {
        setUpdate(info)
        setPhase('available')
      } else {
        setPhase('idle')
      }
    }).catch(() => setPhase('idle'))
  }, [])

  if (dismissed || phase === 'idle' || phase === 'checking') return null

  const handleUpdate = async () => {
    if (!update) return
    setPhase('downloading')
    try {
      const result = await window.api.installAppUpdate(update.downloadUrl, update.version)
      if (result.success) {
        setPhase('done')
      } else {
        setError(result.error ?? 'Unknown error')
        setPhase('error')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setPhase('error')
    }
  }

  const handleOpenRelease = () => {
    if (update) window.api.openUrl(update.releaseUrl)
  }

  return (
    <div className="flex items-center gap-3 px-4 py-2 bg-blue-500/10 border-b border-blue-500/20 text-sm">
      {phase === 'available' && (
        <>
          <span className="text-blue-300 font-medium shrink-0">
            Tools Manager v{update!.version} available
          </span>
          <button
            onClick={handleUpdate}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 transition-colors cursor-pointer shrink-0"
          >
            <Download size={11} />
            {window.api.platform === 'darwin' ? 'Download' : 'Install'}
          </button>
          <button
            onClick={handleOpenRelease}
            className="inline-flex items-center gap-1 text-xs text-blue-400/60 hover:text-blue-300 transition-colors cursor-pointer shrink-0"
          >
            Release notes
            <ExternalLink size={10} />
          </button>
          <button
            onClick={() => setDismissed(true)}
            className="ml-auto text-white/30 hover:text-white/60 transition-colors cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </>
      )}

      {phase === 'downloading' && (
        <>
          <Loader2 size={13} className="animate-spin text-blue-400 shrink-0" />
          <span className="text-blue-300">
            {window.api.platform === 'darwin'
              ? `Downloading v${update!.version}…`
              : `Downloading v${update!.version} — installer will open…`}
          </span>
        </>
      )}

      {phase === 'done' && window.api.platform === 'darwin' && (
        <>
          <CheckCircle2 size={13} className="text-emerald-400 shrink-0" />
          <span className="text-emerald-300">
            DMG opened — drag EWL Tools Manager to Applications, then relaunch.
          </span>
          <button
            onClick={() => setDismissed(true)}
            className="ml-auto text-white/30 hover:text-white/60 transition-colors cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </>
      )}

      {phase === 'error' && (
        <>
          <AlertCircle size={13} className="text-red-400 shrink-0" />
          <span className="text-red-300 text-xs">{error}</span>
          <button
            onClick={() => { setError(null); setPhase('available') }}
            className="text-xs text-red-400/70 hover:text-red-300 transition-colors cursor-pointer shrink-0"
          >
            Retry
          </button>
          <button
            onClick={() => setDismissed(true)}
            className="ml-auto text-white/30 hover:text-white/60 transition-colors cursor-pointer shrink-0"
          >
            <X size={14} />
          </button>
        </>
      )}
    </div>
  )
}

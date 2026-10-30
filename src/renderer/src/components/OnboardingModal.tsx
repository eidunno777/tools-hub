import { useState, useEffect } from 'react'
import { FolderOpen, CheckCircle2, ChevronRight, Loader2 } from 'lucide-react'
import type { HubSettings, ToolSource } from '../../../shared/settings-types'
import { HubConfig } from '../../../shared/hub.config'

interface Props {
  onComplete: (settings: HubSettings) => void
}

type Step = 'detect' | 'choose' | 'done'

function slugify(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').toLowerCase().slice(-40)
}

export function OnboardingModal({ onComplete }: Props) {
  const [step, setStep] = useState<Step>('detect')
  const [detected, setDetected] = useState<ToolSource[]>([])
  const [detecting, setDetecting] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  useEffect(() => {
    setDetecting(true)
    window.api.detectDefaultSources().then((sources) => {
      setDetected(sources)
      // Pre-select all detected sources
      setSelected(new Set(sources.map((s) => s.id)))
      setDetecting(false)
    }).catch(() => {
      setDetecting(false)
    })
  }, [])

  const addManualFolder = async () => {
    const path = await window.api.openFolderDialog()
    if (!path) return
    const folderName = path.split(/[\\/]/).pop() ?? path
    const src: ToolSource = {
      id: slugify(path),
      type: 'folder',
      path,
      label: folderName,
      enabled: true,
      trust: 'trusted',
    }
    setDetected((prev) => {
      if (prev.find((s) => s.path === path)) return prev
      return [...prev, src]
    })
    setSelected((prev) => new Set([...prev, src.id]))
  }

  const finish = async (skip: boolean) => {
    const sources = skip
      ? []
      : detected.filter((s) => selected.has(s.id))

    const current = await window.api.getSettings()
    const updated: HubSettings = {
      ...current,
      sources,
      onboardingComplete: true,
    }
    const saved = await window.api.setSettings(updated)
    onComplete(saved)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div className="w-full max-w-md rounded-xl bg-[#111] border border-white/10 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-white/10">
          <h1 className="text-base font-semibold text-white">Welcome to {HubConfig.productName}</h1>
          <p className="text-xs text-white/40 mt-1">
            Point the hub at a folder that holds your tools. You can add more sources later in Settings.
          </p>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          {step === 'detect' && (
            <>
              <p className="text-xs text-white/60">
                We looked for a tools folder in the default location:
              </p>

              {detecting ? (
                <div className="flex items-center gap-2 text-white/40 text-xs">
                  <Loader2 size={13} className="animate-spin" />
                  Detecting…
                </div>
              ) : detected.length === 0 ? (
                <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-4 py-3 text-xs text-white/40">
                  No folder found at the default location
                  <span className="block mt-1 text-white/25 break-all">
                    {typeof HubConfig.defaultSourcePaths === 'object'
                      ? (window.api.platform === 'win32'
                          ? HubConfig.defaultSourcePaths.windows
                          : HubConfig.defaultSourcePaths.mac)
                      : ''}
                  </span>
                </div>
              ) : (
                <div className="space-y-2">
                  {detected.map((src) => (
                    <label
                      key={src.id}
                      className="flex items-center gap-3 rounded-lg bg-white/[0.04] border border-white/[0.06] px-4 py-3 cursor-pointer hover:bg-white/[0.07] transition-colors"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(src.id)}
                        onChange={(e) => {
                          setSelected((prev) => {
                            const next = new Set(prev)
                            e.target.checked ? next.add(src.id) : next.delete(src.id)
                            return next
                          })
                        }}
                        className="accent-blue-500"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-white">{src.label}</p>
                        <p className="text-[10px] text-white/30 truncate">{src.path}</p>
                      </div>
                      <CheckCircle2 size={14} className={selected.has(src.id) ? 'text-emerald-400' : 'text-white/10'} />
                    </label>
                  ))}
                </div>
              )}

              {/* Add manual folder */}
              <button
                onClick={addManualFolder}
                className="flex items-center gap-2 text-xs text-blue-400 hover:text-blue-300 transition-colors"
              >
                <FolderOpen size={13} />
                Browse for a different folder…
              </button>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-white/10">
          <button
            onClick={() => finish(true)}
            className="text-xs text-white/30 hover:text-white/60 transition-colors"
          >
            Skip for now
          </button>
          <button
            onClick={() => finish(false)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 transition-colors"
          >
            {selected.size > 0 ? 'Add selected &amp; continue' : 'Continue without a source'}
            <ChevronRight size={13} />
          </button>
        </div>
      </div>
    </div>
  )
}

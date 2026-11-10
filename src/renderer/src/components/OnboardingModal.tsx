import { useState, useEffect } from 'react'
import { FolderOpen, CheckCircle2, ChevronRight, ChevronLeft, Loader2, Hammer } from 'lucide-react'
import type { HubSettings, ToolSource } from '../../../shared/settings-types'
import { HubConfig } from '../../../shared/hub.config'

interface Props {
  onComplete: (settings: HubSettings) => void
}

type Step = 'sources' | 'workspace'

function slugify(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').toLowerCase().slice(-40)
}

export function OnboardingModal({ onComplete }: Props) {
  const [step, setStep] = useState<Step>('sources')
  const [detected, setDetected] = useState<ToolSource[]>([])
  const [detecting, setDetecting] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const [makesTools, setMakesTools] = useState<boolean | null>(null)
  const [workspacePath, setWorkspacePath] = useState('')
  const [authorName, setAuthorName] = useState('')

  useEffect(() => {
    setDetecting(true)
    window.api
      .detectDefaultSources()
      .then((sources) => {
        setDetected(sources)
        // Pre-select all detected sources
        setSelected(new Set(sources.map((s) => s.id)))
        setDetecting(false)
      })
      .catch(() => setDetecting(false))
    window.api.getDefaultWorkspacePath().then(setWorkspacePath).catch(() => {})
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
      trust: 'untrusted',
    }
    setDetected((prev) => (prev.find((s) => s.path === path) ? prev : [...prev, src]))
    setSelected((prev) => new Set([...prev, src.id]))
  }

  const chooseWorkspace = async () => {
    const path = await window.api.openFolderDialog()
    if (path) setWorkspacePath(path)
  }

  const finish = async (skip: boolean) => {
    const sources = skip ? [] : detected.filter((s) => selected.has(s.id))
    const wantsWorkspace = !skip && makesTools === true && !!workspacePath

    const current = await window.api.getSettings()
    const updated: HubSettings = {
      ...current,
      sources,
      workspacePath: wantsWorkspace ? workspacePath : current.workspacePath,
      defaultPublishTarget: sources[0]?.id ?? current.defaultPublishTarget,
      authorName: authorName.trim() || current.authorName,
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
            {step === 'sources'
              ? 'Step 1 of 2: point the hub at a folder that holds shared tools. You can add more sources later in Settings.'
              : 'Step 2 of 2: do you make your own tools?'}
          </p>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          {step === 'sources' && (
            <>
              <p className="text-xs text-white/60">Shared folders we found (Google Drive, Dropbox, OneDrive, iCloud):</p>

              {detecting ? (
                <div className="flex items-center gap-2 text-white/40 text-xs">
                  <Loader2 size={13} className="animate-spin" />
                  Detecting…
                </div>
              ) : detected.length === 0 ? (
                <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-4 py-3 text-xs text-white/40">
                  No shared tools folder found. You can pick one below, or skip this and add one later.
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
                            if (e.target.checked) next.add(src.id)
                            else next.delete(src.id)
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

              <button
                onClick={addManualFolder}
                className="flex items-center gap-2 text-xs text-blue-400 hover:text-blue-300 transition-colors"
              >
                <FolderOpen size={13} />
                Browse for a different folder…
              </button>
            </>
          )}

          {step === 'workspace' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { v: true, title: 'Yes, I make tools', hint: 'Create a private Workspace' },
                  { v: false, title: 'Just installing', hint: 'No workspace needed' },
                ].map((o) => (
                  <button
                    key={String(o.v)}
                    onClick={() => setMakesTools(o.v)}
                    className={`rounded-lg border px-3 py-3 text-left transition-colors ${
                      makesTools === o.v
                        ? 'bg-blue-500/20 border-blue-500/40'
                        : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]'
                    }`}
                  >
                    <p className="text-xs font-medium text-white">{o.title}</p>
                    <p className="text-[10px] text-white/40 mt-0.5">{o.hint}</p>
                  </button>
                ))}
              </div>

              {makesTools && (
                <div className="space-y-3">
                  <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-4 py-3">
                    <p className="flex items-center gap-1.5 text-[10px] text-white/30">
                      <Hammer size={10} /> Workspace folder
                    </p>
                    <p className="text-xs text-white/70 break-all mt-1">{workspacePath}</p>
                    <button onClick={chooseWorkspace} className="mt-2 text-xs text-blue-400 hover:text-blue-300">
                      Change…
                    </button>
                  </div>
                  <div>
                    <label className="text-[10px] text-white/30">Your name (shown as the author)</label>
                    <input
                      value={authorName}
                      onChange={(e) => setAuthorName(e.target.value)}
                      placeholder="Your name"
                      className="mt-1 w-full rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-1.5 text-xs text-white placeholder:text-white/25 focus:outline-none focus:border-blue-400/50"
                    />
                  </div>
                  <p className="text-[10px] text-white/30">
                    The workspace is also set up so AI assistants like Cursor and Claude know how to write tools into it.
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-white/10">
          <button onClick={() => finish(true)} className="text-xs text-white/30 hover:text-white/60 transition-colors">
            Skip for now
          </button>
          {step === 'sources' ? (
            <button
              onClick={() => setStep('workspace')}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 transition-colors"
            >
              Next
              <ChevronRight size={13} />
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                onClick={() => setStep('sources')}
                className="flex items-center gap-1 px-2 py-2 text-xs text-white/40 hover:text-white/70"
              >
                <ChevronLeft size={13} />
                Back
              </button>
              <button
                onClick={() => finish(false)}
                disabled={makesTools === null}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 transition-colors disabled:opacity-40"
              >
                Finish
                <ChevronRight size={13} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

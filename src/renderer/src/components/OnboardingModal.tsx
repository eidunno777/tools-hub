import { useState, useEffect, useRef } from 'react'
import { FolderOpen, FolderInput, FileArchive, CheckCircle2, ChevronRight, ChevronLeft, Loader2, Hammer, Download, Sparkles, Layers, X } from 'lucide-react'
import type { DetectedApps } from '../../../shared/types'
import { appDisplayName } from '../../../shared/app-versions'
import type { HubSettings, ToolSource, UserIntent } from '../../../shared/settings-types'
import type { SuggestedToolFolder } from '../../../shared/authoring-types'
import { HubConfig } from '../../../shared/hub.config'
import { ConnectAiInline } from './ConnectAiInline'

interface Props {
  /** `importPaths` are the folders/files picked for "I already have tools"; the app opens the review once setup is saved. */
  onComplete: (settings: HubSettings, importPaths?: string[]) => void
}

type Step = 'intent' | 'details'

const INTENTS: { id: UserIntent; title: string; hint: string; icon: typeof Download }[] = [
  { id: 'install', title: 'Install tools my team shares', hint: 'Use tools from a team library or GitHub', icon: Download },
  { id: 'author', title: 'Make my own tools with AI', hint: 'Build tools for your apps with an AI assistant', icon: Sparkles },
  { id: 'import', title: 'Bring in tools I already have', hint: 'Scripts and plugins already on your computer', icon: FolderInput },
  { id: 'both', title: 'Both', hint: 'Use shared tools and make your own', icon: Layers },
]

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'

function slugify(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').toLowerCase().slice(-40)
}

/** Every host app found on this machine (legacy detectors + adapter-driven hosts). */
function foundAppNames(apps: DetectedApps): string[] {
  const entries: [string, unknown[]][] = [
    ['aftereffects', apps.afterEffects],
    ['cinema4d', apps.cinema4d],
    ['houdini', apps.houdini ?? []],
    ...Object.entries(apps.hosts ?? {}),
  ]
  return entries.filter(([, v]) => v.length > 0).map(([id]) => appDisplayName(id))
}

export function OnboardingModal({ onComplete }: Props) {
  const [step, setStep] = useState<Step>('intent')
  const [intent, setIntent] = useState<UserIntent | null>(null)
  const [apps, setApps] = useState<DetectedApps | null>(null)

  const [folders, setFolders] = useState<ToolSource[]>([])

  const [workspacePath, setWorkspacePath] = useState('')
  const [authorName, setAuthorName] = useState('')
  const [finishing, setFinishing] = useState(false)

  const dialogRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)

  const wantsInstall = intent === 'install' || intent === 'both'
  const wantsAuthor = intent === 'author' || intent === 'both'
  const wantsImport = intent === 'import'
  const [importPaths, setImportPaths] = useState<string[]>([])
  const [suggested, setSuggested] = useState<SuggestedToolFolder[]>([])

  useEffect(() => {
    let cancelled = false
    window.api
      .getDetectedApps()
      .then((a) => !cancelled && setApps(a))
      .catch(() => !cancelled && setApps({ afterEffects: [], cinema4d: [], houdini: [] }))
    window.api
      .getSuggestedToolFolders()
      .then((list) => !cancelled && setSuggested(list))
      .catch(() => {})
    // Keep values from a previous run (Re-run setup in Settings); otherwise offer the default workspace.
    Promise.all([window.api.getSettings(), window.api.getDefaultWorkspacePath()])
      .then(([s, def]) => {
        if (cancelled) return
        setWorkspacePath(s.workspacePath || def)
        setAuthorName(s.authorName ?? '')
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Esc goes back; Tab stays inside the dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && step === 'details') {
        e.preventDefault()
        setStep('intent')
        return
      }
      if (e.key !== 'Tab') return
      const els = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
      if (els.length === 0) return
      const first = els[0]
      const last = els[els.length - 1]
      const active = document.activeElement
      if (!dialogRef.current?.contains(active)) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step])

  const addManualFolder = async () => {
    const path = await window.api.openFolderDialog()
    if (!path) return
    const src: ToolSource = {
      id: slugify(path),
      type: 'folder',
      path,
      label: path.split(/[\\/]/).pop() ?? path,
      enabled: true,
      trust: 'untrusted',
    }
    setFolders((prev) => (prev.find((s) => s.path === path) ? prev : [...prev, src]))
  }

  const addImportPaths = (paths: string[]) =>
    setImportPaths((prev) => [...prev, ...paths.filter((p) => !prev.includes(p))])

  const pickImport = async (mode: 'files' | 'folder') => addImportPaths(await window.api.pickImportPaths(mode))

  const chooseWorkspace = async () => {
    const path = await window.api.openFolderDialog()
    if (path) setWorkspacePath(path)
  }

  const finish = async (skip: boolean) => {
    if (finishing) return
    setFinishing(true)
    try {
      const current = await window.api.getSettings()
      let updated: HubSettings
      if (skip) {
        // Skipping changes nothing but the flag; the checklist shows what is left.
        updated = { ...current, onboardingComplete: true, intent: current.intent ?? 'both' }
      } else {
        // Setup only adds: sources and the workspace that already exist are kept.
        const chosen = wantsInstall ? folders : []
        const added = chosen.filter((s) => !current.sources.some((x) => x.id === s.id || (!!s.path && x.path === s.path)))
        updated = {
          ...current,
          sources: [...current.sources, ...added],
          workspacePath: (wantsAuthor || wantsImport) && workspacePath ? workspacePath : current.workspacePath,
          defaultPublishTarget: current.defaultPublishTarget ?? added[0]?.id,
          authorName: authorName.trim() || current.authorName,
          intent: intent ?? 'both',
          checklistDismissed: false,
          onboardingComplete: true,
        }
      }
      onComplete(await window.api.setSettings(updated), !skip && wantsImport ? importPaths : undefined)
    } finally {
      setFinishing(false)
    }
  }

  const appNames = apps ? foundAppNames(apps) : null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className="w-full max-w-md max-h-[90vh] flex flex-col rounded-xl bg-[#111] border border-white/10 shadow-2xl overflow-hidden"
        onKeyDown={(e) => {
          // Enter in the name field finishes, like a form.
          if (e.key === 'Enter' && step === 'details' && (e.target as HTMLElement).tagName === 'INPUT') {
            void finish(false)
          }
        }}
      >
        <div className="px-6 py-5 border-b border-white/10">
          <h1 id="onboarding-title" className="text-base font-semibold text-white">
            {step === 'intent' ? `Welcome to ${HubConfig.productName}` : 'Almost there'}
          </h1>
          <p className="text-xs text-white/40 mt-1">
            {step === 'intent'
              ? 'What brings you here? You can change this later in Settings.'
              : intent === 'install'
                ? 'Where do your shared tools live?'
                : intent === 'author'
                  ? 'Set up your workspace and AI assistant.'
                  : intent === 'import'
                    ? 'Point at the scripts or plugins you already have. You review everything before it is added.'
                  : 'Connect your shared tools and set up your workspace.'}
          </p>
        </div>

        <div className="px-6 py-5 space-y-5 overflow-y-auto">
          {step === 'intent' && (
            <>
              <div role="radiogroup" aria-label="What brings you here?" className="space-y-2">
                {INTENTS.map((o, i) => {
                  const Icon = o.icon
                  const active = intent === o.id
                  return (
                    <button
                      key={o.id}
                      role="radio"
                      aria-checked={active}
                      autoFocus={i === 0}
                      onClick={() => {
                        setIntent(o.id)
                        requestAnimationFrame(() => nextRef.current?.focus())
                      }}
                      className={`w-full flex items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors ${
                        active ? 'bg-blue-500/20 border-blue-500/40' : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]'
                      }`}
                    >
                      <Icon size={16} className={active ? 'text-blue-300' : 'text-white/40'} />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-white">{o.title}</p>
                        <p className="text-[10px] text-white/40 mt-0.5">{o.hint}</p>
                      </div>
                    </button>
                  )
                })}
              </div>

              <p className="text-[11px] text-white/40" aria-live="polite">
                {appNames === null ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 size={11} className="animate-spin" /> Looking for your creative apps…
                  </span>
                ) : appNames.length > 0 ? (
                  <>Found: {appNames.join(', ')}</>
                ) : (
                  <>No supported apps found. You can add one later in Settings.</>
                )}
              </p>
            </>
          )}

          {step === 'details' && wantsInstall && (
            <section className="space-y-3">
              {intent === 'both' && <h2 className="text-xs font-semibold text-white/70">Shared tools</h2>}
              <p className="text-xs text-white/60">Choose the folder your team keeps its tools in.</p>

              {folders.length > 0 && (
                <div className="space-y-2">
                  {folders.map((src) => (
                    <div
                      key={src.id}
                      className="flex items-center gap-3 rounded-lg bg-white/[0.04] border border-white/[0.06] px-4 py-3"
                    >
                      <FolderOpen size={14} className="shrink-0 text-white/40" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-white">{src.label}</p>
                        <p className="text-[10px] text-white/30 truncate">{src.path}</p>
                      </div>
                      <button
                        onClick={() => setFolders((prev) => prev.filter((s) => s.id !== src.id))}
                        className="p-1 rounded text-white/30 hover:text-white/80 hover:bg-white/10"
                        title="Remove"
                        aria-label={`Remove ${src.label}`}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <button
                onClick={addManualFolder}
                className="flex items-center gap-2 text-xs text-blue-400 hover:text-blue-300 transition-colors"
              >
                <FolderOpen size={13} />
                {folders.length > 0 ? 'Add another folder…' : 'Choose a folder…'}
              </button>
              <p className="text-[10px] text-white/30">
                No folder yet? Finish and add one later. GitHub repos can be added in Settings.
              </p>
            </section>
          )}

          {step === 'details' && wantsImport && (
            <section className="space-y-3">
              <p className="text-xs text-white/60">Choose what to bring in. Nothing is copied or changed until you confirm.</p>

              {suggested.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] text-white/30">Found on this computer</p>
                  {suggested.map((f) => {
                    const picked = importPaths.includes(f.path)
                    return (
                      <button
                        key={f.path}
                        onClick={() =>
                          setImportPaths((prev) => (picked ? prev.filter((p) => p !== f.path) : [...prev, f.path]))
                        }
                        className={`w-full flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition-colors ${
                          picked ? 'bg-blue-500/20 border-blue-500/40' : 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08]'
                        }`}
                      >
                        <FolderOpen size={13} className={picked ? 'text-blue-300' : 'text-white/40'} />
                        <div className="min-w-0">
                          <p className="text-xs text-white">{f.hostLabel} · {f.label}</p>
                          <p className="text-[10px] text-white/30 truncate">{f.path}</p>
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}

              {importPaths.filter((p) => !suggested.some((f) => f.path === p)).map((p) => (
                <div key={p} className="flex items-center gap-3 rounded-lg bg-white/[0.04] border border-white/[0.06] px-3 py-2">
                  <FolderOpen size={13} className="shrink-0 text-white/40" />
                  <p className="flex-1 min-w-0 text-[11px] text-white/70 truncate" title={p}>{p}</p>
                  <button
                    onClick={() => setImportPaths((prev) => prev.filter((x) => x !== p))}
                    className="p-1 rounded text-white/30 hover:text-white/80 hover:bg-white/10"
                    aria-label="Remove"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}

              <div className="flex items-center gap-4">
                <button onClick={() => pickImport('folder')} className="flex items-center gap-2 text-xs text-blue-400 hover:text-blue-300 transition-colors">
                  <FolderOpen size={13} /> Choose a folder…
                </button>
                <button onClick={() => pickImport('files')} className="flex items-center gap-2 text-xs text-blue-400 hover:text-blue-300 transition-colors">
                  <FileArchive size={13} /> Choose files or zips…
                </button>
              </div>
              <p className="text-[10px] text-white/30">You can also do this any time from the + menu, or by dropping files on the window.</p>
            </section>
          )}

          {step === 'details' && (wantsAuthor || wantsImport) && (
            <section className="space-y-3">
              {intent === 'both' && <h2 className="text-xs font-semibold text-white/70">Your tools</h2>}
              <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-4 py-3">
                <p className="flex items-center gap-1.5 text-[10px] text-white/30">
                  <Hammer size={10} /> Workspace folder
                </p>
                <p className="text-xs text-white/70 break-all mt-1">{workspacePath || '…'}</p>
                <button onClick={chooseWorkspace} className="mt-2 text-xs text-blue-400 hover:text-blue-300">
                  Change…
                </button>
              </div>
              <div>
                <label htmlFor="onboarding-author" className="text-[10px] text-white/30">
                  Your name (optional, shown as the author)
                </label>
                <input
                  id="onboarding-author"
                  value={authorName}
                  onChange={(e) => setAuthorName(e.target.value)}
                  placeholder="Your name"
                  className="mt-1 w-full rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-1.5 text-xs text-white placeholder:text-white/25 focus:outline-none focus:border-blue-400/50"
                />
              </div>
              {wantsAuthor && (
                <div>
                  <p className="text-[10px] text-white/30 mb-1.5">Connect your AI assistant so it can build tools for you:</p>
                  <ConnectAiInline />
                </div>
              )}
            </section>
          )}
        </div>

        <div className="flex items-center justify-between px-6 py-4 border-t border-white/10">
          <button
            onClick={() => finish(true)}
            disabled={finishing}
            className="text-xs text-white/30 hover:text-white/60 transition-colors disabled:opacity-40"
          >
            Skip for now
          </button>
          <div className="flex items-center gap-2">
            {step === 'details' && (
              <button
                onClick={() => setStep('intent')}
                className="flex items-center gap-1 px-2 py-2 text-xs text-white/40 hover:text-white/70"
              >
                <ChevronLeft size={13} />
                Back
              </button>
            )}
            {step === 'intent' ? (
              <button
                ref={nextRef}
                onClick={() => setStep('details')}
                disabled={intent === null}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 transition-colors disabled:opacity-40"
              >
                Next
                <ChevronRight size={13} />
              </button>
            ) : (
              <button
                onClick={() => finish(false)}
                disabled={finishing}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 transition-colors disabled:opacity-40"
              >
                {finishing ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                Finish
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

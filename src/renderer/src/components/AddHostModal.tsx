import { useEffect, useMemo, useRef, useState } from 'react'
import { X, Plus, Trash2, Check, AlertTriangle, ArrowLeft, Code2, FolderOpen, Sparkles, ChevronDown, Copy, Wand2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  targetNeedsVersion,
  toHostId,
  validateHostDef,
  type HostDef,
  type HostDetectDef,
  type HostSaveLocation,
  type HostSuggestion,
  type HostTargetDef,
  type HostTestResult,
  type ResearchAgentInfo,
} from '../../../shared/host-defs'
import { buildHostPrompt } from '../../../shared/ai-spec'
import { knownAppDef, matchKnownApp } from '../../../shared/known-apps'
import type { McpClientStatus } from '../../../shared/authoring-types'
import { startHostSetup } from '../hooks/useHostSetup'

interface Props {
  /** Editing an existing host. Omit to add a new one. */
  existing?: { def: HostDef; file: string }
  /** Saved install-folder choices per host id. */
  appPaths: Record<string, string>
  locations: HostSaveLocation[]
  /** Open straight on the review of a host the AI already set up. */
  review?: { def: HostDef; summary?: string }
  onClose: () => void
  /** `appPath` is set when the user chose (or cleared) the app's install folder. */
  onSaved: (appPath: { id: string; path: string } | null) => void | Promise<void>
}

interface Row {
  /** Stable target id for existing rows; empty for new rows (derived from the label). */
  key: string
  label: string
  type: 'file' | 'folder'
  extension: string
  /** Path template, e.g. `{installPath}/Scripts`. */
  path: string
  /** Set when the definition has different Windows/macOS paths (edited via JSON). */
  pathObj?: { windows?: string; mac?: string }
  extra: Pick<HostTargetDef, 'summary' | 'starter' | 'binary' | 'setup'>
}

const INPUT =
  'w-full rounded-md bg-white/[0.06] border border-white/10 px-2.5 py-2 text-xs text-white placeholder:text-white/25 focus:outline-none focus:border-blue-400/50'
const SUB_BUTTON =
  'shrink-0 flex items-center gap-1.5 px-2.5 py-2 rounded-md bg-white/[0.07] hover:bg-white/[0.12] text-xs text-white/80 transition-colors disabled:opacity-40'

function titleCase(s: string): string {
  const t = s.replace(/-/g, ' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

function rowsFromDef(def: HostDef): Row[] {
  return Object.entries(def.targets).map(([key, t]) => ({
    key,
    label: t.label ?? titleCase(key),
    type: t.type === 'file' ? 'file' : 'folder',
    extension: t.extension ?? '',
    path: typeof t.path === 'string' ? t.path : '',
    pathObj: typeof t.path === 'string' ? undefined : t.path,
    extra: { summary: t.summary, starter: t.starter, binary: t.binary, setup: t.setup },
  }))
}

function newRow(): Row {
  return { key: '', label: '', type: 'folder', extension: '', path: '', extra: {} }
}

function rowFromSuggestion(s: HostSuggestion): Row {
  return { key: '', label: s.label, type: s.type, extension: s.extension ?? '', path: s.path, pathObj: s.paths, extra: {} }
}

/** Unique target ids: existing rows keep theirs, new rows derive one from the label. */
function keyRows(rows: Row[]): string[] {
  const used = new Set<string>()
  return rows.map((r) => {
    const base = r.key || toHostId(r.label) || 'tools'
    let k = base
    for (let n = 2; used.has(k); n++) k = `${base}-${n}`
    used.add(k)
    return k
  })
}

function buildDef(f: {
  id: string
  displayName: string
  base: Pick<HostDef, 'icon' | 'color' | 'notes' | 'docs'>
  detect?: HostDetectDef
  rows: Row[]
}): HostDef {
  const keys = keyRows(f.rows)
  const targets: Record<string, HostTargetDef> = {}
  f.rows.forEach((r, i) => {
    const t: HostTargetDef = { path: r.pathObj ?? r.path.trim() }
    if (r.label.trim()) t.label = r.label.trim()
    if (r.extra.summary) t.summary = r.extra.summary
    if (r.type === 'file') {
      t.type = 'file'
      const ext = r.extension.trim().replace(/^\.+/, '')
      t.extension = ext ? `.${ext}` : ''
    }
    if (r.extra.binary) t.binary = true
    if (r.extra.starter) t.starter = r.extra.starter
    if (r.extra.setup) t.setup = r.extra.setup
    targets[keys[i]] = t
  })
  const def: HostDef = { id: f.id, displayName: f.displayName.trim() } as HostDef
  if (f.base.icon) def.icon = f.base.icon
  if (f.base.color) def.color = f.base.color
  if (f.detect) def.detect = f.detect
  def.targets = targets
  if (f.base.notes) def.notes = f.base.notes
  if (f.base.docs?.length) def.docs = f.base.docs
  return def
}

function locationLabel(l: HostSaveLocation): string {
  if (l.origin === 'workspace') return 'Everyone who uses my workspace'
  if (l.origin === 'personal') return 'Only me, on this computer'
  return l.label
}

export function AddHostModal({ existing, appPaths, locations, review: initialReview, onClose, onSaved }: Props) {
  const editing = !!existing
  const initial = existing?.def

  const [displayName, setDisplayName] = useState(initial?.displayName ?? '')
  const [idOverride, setIdOverride] = useState('')
  const [base, setBase] = useState<Pick<HostDef, 'icon' | 'color' | 'notes' | 'docs'>>({ icon: initial?.icon, color: initial?.color, notes: initial?.notes, docs: initial?.docs })
  const [rows, setRows] = useState<Row[]>(initial ? rowsFromDef(initial) : [newRow()])
  const [detect, setDetect] = useState<HostDetectDef | undefined>(initial?.detect)
  const initialAppPath = initial ? (appPaths[initial.id] ?? '') : ''
  const [appPath, setAppPath] = useState(initialAppPath)

  const [advanced, setAdvanced] = useState(false)
  const [jsonMode, setJsonMode] = useState(false)
  const [jsonText, setJsonText] = useState('')

  const existingDir = existing ? existing.file.replace(/[\\/][^\\/]+$/, '') : undefined
  const [dir, setDir] = useState(existingDir ?? locations[0]?.dir ?? '')
  const [saving, setSaving] = useState(false)
  const pressStartedOnBackdrop = useRef(false)

  const id = initial?.id ?? (idOverride.trim() || toHostId(displayName))

  const [clients, setClients] = useState<McpClientStatus[]>([])
  useEffect(() => {
    window.api.getMcpStatus().then(setClients).catch(() => {})
  }, [])
  const connected = clients.filter((c) => c.connected).map((c) => c.label)

  /** Apps Tools Hub already has a profile for are added straight away, without running an AI. Returns true if handled. */
  const addFromCatalog = async (): Promise<boolean> => {
    const app = matchKnownApp(displayName)
    if (!app) return false
    const snap = await window.api.getHosts()
    const existingHost = snap.custom.find((h) => h.def.id === app.id)
    if (existingHost) {
      toast.info(`${app.displayName} is already added`)
      return true
    }
    const res = await window.api.addKnownApp(app.id, dir)
    if (!res.ok) {
      toast.error(res.errors.join(' '))
      return true
    }
    await showReview(knownAppDef(app))
    return true
  }

  // Asking an AI: copy a prompt, then watch for the host file it creates and finish automatically.
  const [manualOpen, setManualOpen] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const baselineIds = useRef<Set<string>>(new Set())

  const copyPrompt = async (): Promise<void> => {
    const name = displayName.trim()
    if (name.length < 2) return
    try {
      if (await addFromCatalog()) return
      const settings = await window.api.getSettings()
      const found = (await window.api.suggestHostFolders({ name })).filter((s) => s.exists).map((s) => s.abs)
      await navigator.clipboard.writeText(buildHostPrompt({ appName: name, workspacePath: settings.workspacePath, found }))
      baselineIds.current = new Set((await window.api.getHosts()).custom.map((h) => h.def.id))
      setWaiting(true)
      toast.success('Prompt copied. Paste it into your AI app.')
    } catch {
      toast.error('Could not copy to the clipboard')
    }
  }

  // Whichever way the AI ran, finish by showing what it set up and where things will go.
  const [review, setReview] = useState<{ def: HostDef; result?: HostTestResult; summary?: string } | null>(null)
  const showReview = async (def: HostDef, summary?: string): Promise<void> => {
    setWaiting(false)
    await onSaved(null)
    const { result } = await window.api.testHost(def).catch(() => ({ result: undefined }))
    setReview({ def, result, summary })
  }

  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => {
      window.api
        .getHosts()
        .then((snap) => {
          const added = snap.custom.find((h) => !baselineIds.current.has(h.def.id))
          if (added) return showReview(added.def)
        })
        .catch(() => {})
    }, 2000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting])

  // Running the user's own coding agent in the background, so there is nothing to copy or paste.
  const [agents, setAgents] = useState<ResearchAgentInfo[]>([])
  const [agentId, setAgentId] = useState<ResearchAgentInfo['id'] | ''>('')
  useEffect(() => {
    if (editing) return
    window.api
      .listResearchAgents()
      .then((list) => {
        setAgents(list)
        setAgentId((cur) => cur || list[0]?.id || '')
      })
      .catch(() => {})
  }, [editing])

  useEffect(() => {
    if (initialReview) void showReview(initialReview.def, initialReview.summary)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const startResearch = async (): Promise<void> => {
    if (!agentId || displayName.trim().length < 2) return
    if (await addFromCatalog()) return
    setWaiting(false)
    const name = displayName.trim()
    const res = await startHostSetup(name, agentId)
    if (!res.ok) {
      toast.error(res.error ?? 'Could not start')
      return
    }
    // It keeps running in the background; progress shows in the Settings host list.
    toast.info(`Setting up ${name} in the background. You can keep working.`)
    onClose()
  }

  const loadDef = (def: HostDef): void => {
    setDisplayName(def.displayName)
    if (!initial) setIdOverride(def.id)
    setBase({ icon: def.icon, color: def.color, notes: def.notes, docs: def.docs })
    setRows(rowsFromDef(def))
    setDetect(def.detect)
  }

  const keys = useMemo(() => keyRows(rows), [rows])

  // Tools Hub works out what can be installed: it looks for the app on this computer and proposes folders.
  // Until the user edits the list themselves, the proposals simply become the list.
  const rowsEdited = useRef(false)
  const [suggestions, setSuggestions] = useState<HostSuggestion[]>([])
  const [scanning, setScanning] = useState(false)
  const suggestSeq = useRef(0)
  useEffect(() => {
    if (editing || jsonMode) return
    const name = displayName.trim()
    if (name.length < 2 && !appPath) {
      setSuggestions([])
      setScanning(false)
      return
    }
    const seq = ++suggestSeq.current
    setScanning(true)
    const t = setTimeout(() => {
      window.api
        .suggestHostFolders({ name, appPath: appPath || undefined })
        .then((list) => {
          if (seq !== suggestSeq.current) return
          setSuggestions(list)
          setScanning(false)
          if (!rowsEdited.current) setRows(list.length ? list.map(rowFromSuggestion) : [newRow()])
        })
        .catch(() => seq === suggestSeq.current && setScanning(false))
    }, 450)
    return () => clearTimeout(t)
  }, [displayName, appPath, editing, jsonMode])

  const unusedSuggestions = suggestions.filter((s) => !rows.some((r) => r.path === s.path))

  // The def being edited: from the JSON box in JSON mode, otherwise from the form.
  const parsed = useMemo<{ def?: HostDef; parseError?: string }>(() => {
    if (!jsonMode) return { def: buildDef({ id, displayName, base, detect, rows }) }
    try {
      return { def: JSON.parse(jsonText) as HostDef }
    } catch (err) {
      return { parseError: (err as Error).message }
    }
  }, [jsonMode, jsonText, id, displayName, base, detect, rows])

  const validation = useMemo(() => {
    if (parsed.parseError) return { errors: [`That is not valid JSON: ${parsed.parseError}`], def: undefined }
    const errors: string[] = []
    if (!jsonMode) {
      if (!displayName.trim()) errors.push('Give the app a name.')
      else if (!id) errors.push('The name needs some letters or numbers.')
      for (const r of rows) {
        const what = r.label.trim() || 'this kind of tool'
        if (!r.label.trim()) errors.push('Name each kind of tool (for example "Scripts").')
        else if (!r.path.trim() && !r.pathObj) errors.push(`Choose the folder ${what} go into.`)
        if (r.type === 'file' && !r.extension.trim()) errors.push(`Enter the file type for ${what} (for example .jsx).`)
      }
    }
    if (errors.length === 0) {
      const v = validateHostDef(parsed.def)
      errors.push(...v.errors)
      if (v.def && !v.def.detect && !appPath && Object.values(v.def.targets).some(targetNeedsVersion)) {
        errors.push('Choose where the app is installed (first step above).')
      }
      if (errors.length === 0) return { errors, def: v.def }
    }
    return { errors: [...new Set(errors)], def: undefined }
  }, [parsed, jsonMode, displayName, id, rows, appPath])

  // Live dry run: where would each folder resolve on this machine?
  const [test, setTest] = useState<HostTestResult | null>(null)
  const testSeq = useRef(0)
  useEffect(() => {
    const def = validation.def
    if (!def) {
      setTest(null)
      return
    }
    const seq = ++testSeq.current
    const t = setTimeout(() => {
      window.api
        .testHost(def, appPath || undefined)
        .then((res) => {
          if (seq === testSeq.current) setTest(res.result ?? null)
        })
        .catch(() => {})
    }, 300)
    return () => clearTimeout(t)
  }, [validation.def, appPath])

  const requestClose = (): void => {
    if (!editing && (manualOpen || jsonMode) && displayName.trim() && !window.confirm('Discard this host app?')) return
    onClose()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const editRows = (fn: (rs: Row[]) => Row[]): void => {
    rowsEdited.current = true
    setRows(fn)
  }
  const patchRow = (i: number, p: Partial<Row>): void => editRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)))

  const resolvedPath = (i: number): string | null | undefined => test?.targets.find((t) => t.name === keys[i])?.paths[0]?.path

  const browseApp = async (): Promise<void> => {
    const res = await window.api.pickHostFolder({
      title: `Select where ${displayName.trim() || 'the app'} is installed`,
      defaultPath: appPath || undefined,
    })
    if (res) setAppPath(res.path)
  }

  const browseRow = async (i: number): Promise<void> => {
    const r = rows[i]
    const res = await window.api.pickHostFolder({
      title: `Select the folder ${displayName.trim() || 'the app'} loads ${r.label.trim() || 'tools'} from`,
      defaultPath: resolvedPath(i) || appPath || undefined,
      appPath: appPath || undefined,
    })
    if (res) patchRow(i, { path: res.template, pathObj: undefined })
  }

  const toggleJson = (): void => {
    if (!jsonMode) {
      setJsonText(JSON.stringify(parsed.def, null, 2))
      setJsonMode(true)
      return
    }
    if (parsed.parseError || !parsed.def || typeof parsed.def !== 'object') {
      toast.error('Fix the JSON before switching back.')
      return
    }
    loadDef(parsed.def)
    setJsonMode(false)
  }

  const save = async (): Promise<void> => {
    const def = validation.def
    if (!def || !dir) return
    setSaving(true)
    try {
      const res = await window.api.saveHost(def, dir)
      if (!res.ok) {
        toast.error(res.errors.join(' '))
        return
      }
      toast.success(`${def.displayName} added`)
      await onSaved(appPath !== initialAppPath ? { id: def.id, path: appPath } : null)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const showForm = editing || manualOpen || jsonMode
  const hasInput = !!displayName.trim() || rows.some((r) => r.path || r.label)

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 px-4"
      onMouseDown={(e) => { pressStartedOnBackdrop.current = e.target === e.currentTarget }}
      onClick={(e) => {
        e.stopPropagation() // rendered inside the Settings panel, whose backdrop closes on click
        if (e.target === e.currentTarget && pressStartedOnBackdrop.current) requestClose()
        pressStartedOnBackdrop.current = false
      }}
    >
      <div
        className="relative w-full max-w-xl max-h-[92vh] flex flex-col rounded-xl bg-[#111] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h2 className="text-sm font-semibold text-white">{editing ? `Edit ${initial?.displayName}` : 'Add a host app'}</h2>
          <button onClick={requestClose} className="text-white/40 hover:text-white/80">
            <X size={16} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-5 overflow-y-auto">
          {review && (
            <div className="space-y-4">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium text-white">
                  <Check size={15} className="text-emerald-400" /> {review.def.displayName} is ready
                </p>
                <p className="mt-1 text-[11px] text-white/45">
                  You can now make and install these kinds of tools. Check the folders look right; change them any time in Settings.
                </p>
                {review.summary && (
                  <p className="mt-2 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white/[0.03] px-3 py-2 text-[11px] leading-relaxed text-white/55">
                    {review.summary}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                {Object.entries(review.def.targets).map(([key, t]) => {
                  const res = review.result?.targets.find((x) => x.name === key)
                  const p = res?.paths[0]
                  return (
                    <div key={key} className="rounded-lg border border-white/[0.07] bg-white/[0.03] px-3 py-2.5">
                      <p className="text-xs font-medium text-white">
                        {t.label ?? key}
                        {t.type === 'file' && t.extension ? <span className="ml-1.5 font-normal text-white/40">{t.extension} files</span> : null}
                      </p>
                      {t.summary && <p className="mt-0.5 text-[11px] text-white/45">{t.summary}</p>}
                      <p className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-white/35" title={p?.path ?? undefined}>
                        {p?.exists ? <Check size={11} className="shrink-0 text-emerald-400" /> : null}
                        {p?.path ?? (res?.needsVersion ? 'Choose the app folder in Settings' : 'Not available on this OS')}
                        {p && !p.exists ? ' (created on first install)' : ''}
                      </p>
                      {t.setup && <p className="mt-1 text-[11px] text-blue-200/70">After installing: {t.setup}</p>}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {!showForm && !review && (
            <>

              <div className="rounded-xl border border-blue-400/25 bg-blue-500/[0.07] p-4">
                <div className="flex items-center gap-2">
                  <Sparkles size={15} className="shrink-0 text-blue-300" />
                  <p className="text-sm font-medium text-white">Let your AI set it up</p>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-white/50">
                  It works out where the app is installed, what kinds of tools it accepts and where each one goes, then checks it on
                  this computer.
                </p>

                <div className="mt-3 flex gap-2">
                      <input
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && agentId && startResearch()}
                        placeholder="App name, e.g. Rive"
                        className={INPUT}
                      />
                      {agentId ? (
                        <button
                          onClick={startResearch}
                          disabled={displayName.trim().length < 2}
                          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-500/80 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-40"
                        >
                          <Wand2 size={12} /> Figure it out
                        </button>
                      ) : null}
                      <button
                        onClick={copyPrompt}
                        disabled={displayName.trim().length < 2}
                        title={displayName.trim().length < 2 ? 'Type the app name first' : undefined}
                        className="flex shrink-0 items-center gap-1.5 rounded-lg border border-blue-500/30 bg-blue-500/20 px-3 py-1.5 text-xs font-medium text-blue-200 hover:bg-blue-500/30 disabled:opacity-40 disabled:hover:bg-blue-500/20"
                      >
                        <Copy size={12} /> {agentId ? 'Copy' : 'Copy prompt'}
                      </button>
                    </div>
                    <p className="mt-2 flex flex-wrap items-center gap-1 text-[11px] text-white/40">
                      {waiting ? (
                        <span className="text-blue-200/80">Waiting for your AI… Tools Hub picks the app up as soon as it&apos;s added.</span>
                      ) : agentId ? (
                        <>
                          Runs
                          {agents.length > 1 ? (
                            <select
                              value={agentId}
                              onChange={(e) => setAgentId(e.target.value as ResearchAgentInfo['id'])}
                              className="rounded bg-white/[0.06] px-1 py-px text-[11px] text-white/70 focus:outline-none"
                            >
                              {agents.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-white/60">{agents[0]?.label}</span>
                          )}
                          in the background. Or copy the prompt into any AI chat.
                        </>
                      ) : connected.length > 0 ? (
                        `Connected: ${connected.join(', ')}. Paste the prompt there.`
                      ) : (
                        'Paste the prompt into any AI chat. Connect an AI app in Settings and it can do it all itself.'
                      )}
                    </p>
              </div>

              <button onClick={() => setManualOpen(true)} className="text-[11px] text-white/35 hover:text-white/60">
                Set it up manually…
              </button>
            </>
          )}

          {showForm && !editing && (
            <button
              onClick={() => {
                setManualOpen(false)
                setJsonMode(false)
              }}
              className="flex items-center gap-1 text-[11px] text-white/40 hover:text-white/70"
            >
              <ArrowLeft size={12} /> Back to apps
            </button>
          )}

          {showForm && (jsonMode ? (
            <div>
              <p className="mb-1.5 text-[11px] text-white/40">Paste or edit the host definition.</p>
              <textarea
                value={jsonText}
                onChange={(e) => setJsonText(e.target.value)}
                spellCheck={false}
                rows={18}
                className={`${INPUT} font-mono text-[11px] resize-none`}
              />
            </div>
          ) : (
            <>
              <div>
                <label className="text-xs font-medium text-white/80">App name</label>
                <input
                  autoFocus={!editing}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ableton Live"
                  className={`${INPUT} mt-1.5`}
                />
              </div>

              <div>
                <label className="text-xs font-medium text-white/80">What can you install into it?</label>
                <p className="mt-1 text-[11px] text-white/40">
                  {scanning ? (
                    <>Looking for {displayName.trim() || 'the app'} on this computer…</>
                  ) : suggestions.length > 0 ? (
                    <>
                      <span className="text-emerald-300/80">Tools Hub found these on this computer.</span> Remove any you don&apos;t need.
                    </>
                  ) : displayName.trim().length >= 2 && !editing ? (
                    <>Couldn&apos;t find its folders automatically. Pick the app&apos;s folder below, ask your AI, or add them yourself.</>
                  ) : (
                    <>Type the app name and Tools Hub will find its plugin, script or skill folders.</>
                  )}
                </p>
                <div className="mt-2 space-y-2.5">
                  {rows.map((r, i) => {
                    const shown = resolvedPath(i)
                    const found = test?.targets.find((t) => t.name === keys[i])?.paths[0]
                    return (
                      <div key={i} className="space-y-2.5 rounded-lg border border-white/[0.07] bg-white/[0.03] p-3">
                        <div className="flex items-center gap-2">
                          <input
                            value={r.label}
                            onChange={(e) => patchRow(i, { label: e.target.value })}
                            placeholder="Kind of tool, e.g. Scripts, Plugins, Presets"
                            className={INPUT}
                          />
                          <button
                            onClick={() => editRows((rs) => rs.filter((_, j) => j !== i))}
                            disabled={rows.length === 1}
                            className="shrink-0 text-white/30 hover:text-red-300 disabled:opacity-20"
                            title="Remove"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-white/60">
                          <span className="text-white/40">Each one is</span>
                          {(['folder', 'file'] as const).map((t) => (
                            <label key={t} className="flex cursor-pointer items-center gap-1.5">
                              <input
                                type="radio"
                                checked={r.type === t}
                                onChange={() => patchRow(i, { type: t })}
                                className="accent-blue-400"
                              />
                              {t === 'folder' ? 'a folder' : 'a single file'}
                            </label>
                          ))}
                          {r.type === 'file' && (
                            <input
                              value={r.extension}
                              onChange={(e) => patchRow(i, { extension: e.target.value })}
                              placeholder=".jsx"
                              className={`${INPUT} w-20 font-mono`}
                            />
                          )}
                        </div>

                        <div>
                          <p className="mb-1.5 text-[11px] text-white/40">Copy them into this folder</p>
                          <div className="flex gap-2">
                            <div
                              className={`${INPUT} flex-1 min-w-0 truncate ${shown || r.path ? 'text-white/80' : 'text-white/30'}`}
                              title={shown ?? r.path}
                            >
                              {shown ?? (r.path || (r.pathObj ? 'Not available on this OS' : 'No folder chosen'))}
                            </div>
                            <button onClick={() => browseRow(i)} className={SUB_BUTTON}>
                              <FolderOpen size={13} /> Choose folder
                            </button>
                          </div>
                          {found?.path && (
                            <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-white/35">
                              {found.exists ? (
                                <>
                                  <Check size={11} className="text-emerald-400" /> Folder found
                                </>
                              ) : (
                                'Folder will be created on the first install'
                              )}
                            </p>
                          )}
                        </div>
                      </div>
                    )
                  })}
                  <div className="flex flex-wrap items-center gap-2">
                    {unusedSuggestions.map((s) => (
                      <button
                        key={s.path}
                        onClick={() => editRows((rs) => [...rs.filter((r) => r.label || r.path), rowFromSuggestion(s)])}
                        title={s.abs}
                        className="flex items-center gap-1 rounded-full border border-blue-400/25 bg-blue-500/10 px-2.5 py-1 text-[11px] text-blue-200 hover:bg-blue-500/20"
                      >
                        <Plus size={11} /> {s.label}
                      </button>
                    ))}
                    <button
                      onClick={() => editRows((rs) => [...rs, newRow()])}
                      className="flex items-center gap-1 text-[11px] text-blue-300 hover:text-blue-200"
                    >
                      <Plus size={12} /> Add another kind of tool
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-3">
                <p className="text-xs font-medium text-white/80">Tools Hub didn&apos;t find the right folders?</p>
                <p className="mt-1 text-[11px] text-white/40">
                  Choose the app&apos;s own folder (where it is installed) and Tools Hub will look inside it.
                </p>
                <div className="mt-2 flex gap-2">
                  <div className={`${INPUT} flex-1 min-w-0 truncate ${appPath ? 'text-white/80' : 'text-white/30'}`} title={appPath}>
                    {appPath || 'Not chosen'}
                  </div>
                  <button onClick={browseApp} className={SUB_BUTTON}>
                    <FolderOpen size={13} /> Choose folder
                  </button>
                  {appPath && (
                    <button onClick={() => setAppPath('')} className="text-white/30 hover:text-white/70" title="Clear">
                      <X size={14} />
                    </button>
                  )}
                </div>
              </div>
            </>
          ))}

          {showForm && hasInput && validation.errors.length > 0 && (
            <div className="space-y-1">
              {validation.errors.slice(0, 3).map((e, i) => (
                <p key={i} className="flex gap-1.5 text-[11px] text-amber-300/80">
                  <AlertTriangle size={12} className="mt-px shrink-0" /> {e}
                </p>
              ))}
            </div>
          )}

          {showForm && <div>
            <button
              onClick={() => setAdvanced((a) => !a)}
              className="flex items-center gap-1 text-[11px] text-white/35 hover:text-white/60"
            >
              <ChevronDown size={12} className={`transition-transform ${advanced ? '' : '-rotate-90'}`} /> Advanced
            </button>
            {advanced && (
              <div className="mt-2 space-y-3 rounded-lg border border-white/[0.07] bg-white/[0.02] p-3">
                {!editing && locations.length > 1 && (
                  <div>
                    <label className="text-[11px] text-white/40">Save to</label>
                    <select value={dir} onChange={(e) => setDir(e.target.value)} className={`${INPUT} mt-1.5`}>
                      {locations.map((l) => (
                        <option key={l.dir} value={l.dir}>
                          {locationLabel(l)}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1.5 text-[11px] text-white/30">Defaults to your workspace, so teammates get it too.</p>
                  </div>
                )}
                {!editing && !jsonMode && (
                  <div>
                    <label className="text-[11px] text-white/40">Internal id (made from the name)</label>
                    <input
                      value={idOverride || id}
                      onChange={(e) => setIdOverride(e.target.value.toLowerCase().replace(/\s+/g, '-'))}
                      className={`${INPUT} mt-1.5 font-mono`}
                    />
                  </div>
                )}
                <button onClick={toggleJson} className="flex items-center gap-1.5 text-[11px] text-white/50 hover:text-white/80">
                  <Code2 size={12} /> {jsonMode ? 'Back to the simple form' : 'Edit as JSON'}
                </button>
              </div>
            )}
          </div>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/10 px-5 py-3">
          {showForm ? (
            <>
              <button onClick={requestClose} className="px-3 py-1.5 text-xs text-white/50 hover:text-white/80">
                Cancel
              </button>
              <button
                onClick={save}
                disabled={!validation.def || saving || !dir}
                className="rounded-md bg-blue-500/80 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-40 disabled:hover:bg-blue-500/80"
              >
                {editing ? 'Save changes' : 'Add host app'}
              </button>
            </>
          ) : (
            <button onClick={requestClose} className="rounded-md bg-white/[0.08] px-4 py-1.5 text-xs font-medium text-white/80 hover:bg-white/[0.14]">
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

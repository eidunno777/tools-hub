import { useEffect, useMemo, useState } from 'react'
import { X, Loader2, FileText, FolderOpen, Archive } from 'lucide-react'
import { toast } from 'sonner'
import { getKind, kindsForHost, listKindHosts } from '../../../shared/tool-kinds'
import type {
  ImportAnalysis,
  ImportBatchItem,
  ImportBatchResponse,
  ImportBatchRow,
  ImportMode,
  ImportPlacement,
  InPlaceCheck,
} from '../../../shared/authoring-types'

interface Props {
  items: ImportAnalysis[]
  onClose: (changed: boolean) => void
  /** Show only these tools in the library (the ones just added). */
  onView?: (ids: string[]) => void
}

interface RowState {
  selected: boolean
  mode: ImportMode
  kindKey?: string
}

type Done = Extract<ImportBatchResponse, { ok: true }>

const fileName = (p: string): string => p.split(/[\\/]/).pop() ?? p

/** One review list for everything the user dropped or picked: choose what to add and how, then add it in one go. */
export function ImportReviewModal({ items, onClose, onView }: Props) {
  const hosts = useMemo(() => listKindHosts(), [])
  const [placement, setPlacement] = useState<ImportPlacement>('copy')
  const [rows, setRows] = useState<RowState[]>(() =>
    items.map((it) => ({
      selected: true,
      mode: it.mode ?? 'package',
      kindKey: it.draft.kindKey,
    }))
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  /** Whether each path may be managed where it is (null while asking). */
  const [scopes, setScopes] = useState<InPlaceCheck[] | null>(null)
  useEffect(() => {
    let live = true
    window.api.checkInPlace(items.map((it) => it.path)).then((r) => live && setScopes(r))
    return () => {
      live = false
    }
  }, [items])
  const refused = scopes?.find((c) => !c.allowed)
  const inPlaceHint = scopes === null ? 'Checking the folder…' : refused?.message
  /** Rows that failed for a reason a second try can fix. */
  const [retry, setRetry] = useState<ImportBatchItem[]>([])

  const patch = (i: number, p: Partial<RowState>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)))

  const needsKind = (it: ImportAnalysis, r: RowState): boolean => !it.alreadyManaged && !it.updatesToolId && !r.kindKey
  const chosen = items.map((it, i) => ({ it, r: rows[i], i })).filter((x) => x.r.selected)
  const blocked = chosen.some((x) => needsKind(x.it, x.r))

  /** How many tools a row will become. */
  const toolCount = (it: ImportAnalysis, r: RowState): number => (r.mode === 'split' && it.split ? it.split.length : 1)
  const total = chosen.reduce((n, x) => n + (x.it.updatesToolId ? 0 : toolCount(x.it, x.r)), 0)
  const updates = chosen.filter((x) => x.it.updatesToolId).length

  /** What pressing the button will do, in the artist's terms: tools added and files moved. */
  const moves = placement === 'copy' ? 0 : chosen.reduce((n, x) => n + movesFor(x.it, x.r), 0)

  /** Everything sent comes from the review: the files' fingerprint and the tool ids it showed. */
  const batchItems = (): ImportBatchItem[] => {
    const allSelected = chosen.length === items.length
    return chosen.map(({ it, r }) => ({
      path: it.path,
      mode: it.split ? r.mode : undefined,
      kindKey: it.alreadyManaged || it.updatesToolId ? undefined : r.kindKey,
      updatesToolId: it.updatesToolId,
      fingerprint: it.fingerprint,
      // Ids depend on which other rows are imported with it, so they are only promised when the whole list goes.
      expectedIds: allSelected && !it.updatesToolId && !it.alreadyManaged ? expectedIdsOf(it, r) : undefined,
    }))
  }

  const run = async (batch: ImportBatchItem[]) => {
    setBusy(true)
    setError(null)
    try {
      const res = await window.api.importBatch({ placement, items: batch })
      if (!res.ok) {
        setError(res.error)
        return
      }
      const merged: Done = done
        ? { ...res, added: [...done.added, ...res.added], updated: [...done.updated, ...res.updated] }
        : res
      const problems = res.needsReview.length + res.skipped.length + res.errors.length
      if (problems === 0) {
        const ids = merged.added
        toast.success(summary(merged), {
          description: placement === 'in-place' ? 'Teammates see these after adding the same folder in Settings > Tool Sources.' : undefined,
        })
        // Straight to the new tools when they are the whole point of the import.
        if (onView && ids.length > 0) onView(ids)
        onClose(true)
      } else {
        setRetry(retryItems(batch, res.errors, items))
        setDone(merged)
      }
    } finally {
      setBusy(false)
    }
  }

  const submit = () => run(batchItems())
  const retryFailed = () => run(retry)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4" onClick={() => onClose(!!done)}>
      <div
        className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-xl bg-[#111] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h2 className="text-sm font-semibold text-white">
            {done ? 'Done' : `Add ${items.length} item${items.length === 1 ? '' : 's'}`}
          </h2>
          <button onClick={() => onClose(!!done)} className="text-white/40 hover:text-white/80">
            <X size={16} />
          </button>
        </div>

        {done ? (
          <div className="px-5 py-4 space-y-3 overflow-y-auto text-xs">
            <p className="text-white/80">{summary(done)}</p>
            <ResultList title="Not added" tone="text-red-300" rows={done.errors} />
            {done.errors.some((e) => e.code === 'changed') && (
              <p className="text-[11px] text-amber-300/80">Files marked as changed were left alone. Add them again to review what is there now.</p>
            )}
            <ResultList title="Skipped" tone="text-white/50" rows={done.skipped} />
            <ResultList title="Pick the host app first, then add them again" tone="text-amber-300" rows={done.needsReview} />
            {done.added.length > 0 && (
              <p className="text-[11px] text-white/40">Nothing is installed yet. Press Install on a tool when you want it in its app.</p>
            )}
            {done.added.length > 0 && placement === 'in-place' && (
              <p className="text-[11px] text-white/40">
                Teammates see these after adding the same folder in Settings &gt; Tool Sources.
              </p>
            )}
          </div>
        ) : (
          <div className="px-5 py-4 space-y-4 overflow-y-auto">
            <div className="grid grid-cols-2 gap-2">
              <PlacementOption
                active={placement === 'copy'}
                onClick={() => setPlacement('copy')}
                title="Copy into My Tools"
                hint="Originals stay untouched."
              />
              <PlacementOption
                active={placement === 'in-place'}
                onClick={() => setPlacement('in-place')}
                title="Manage in this folder"
                hint={inPlaceHint ?? 'Their folder becomes a source. Loose files move into their own folders.'}
                disabled={!scopes || !!refused}
              />
            </div>

            <ul className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-white/[0.02]">
              {items.map((it, i) => {
                const r = rows[i]
                const Icon = it.isZip ? Archive : it.isFile ? FileText : FolderOpen
                const kind = getKind(r.kindKey ?? '')
                return (
                  <li key={it.path} className="flex items-start gap-3 px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={r.selected}
                      onChange={(e) => patch(i, { selected: e.target.checked })}
                      className="mt-1 accent-blue-500"
                    />
                    <Icon size={14} className="text-white/40 mt-1 shrink-0" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-xs text-white/85 truncate" title={it.path}>{it.draft.manifest.name || it.name}</p>
                        {it.updatesToolId && <Badge tone="blue">Updates {it.updatesToolName}</Badge>}
                        {it.alreadyInstalled && (
                          <Badge tone="amber" title="A copy is already in the app and the hub does not manage it. Adding it will not touch that copy.">
                            Already installed
                          </Badge>
                        )}
                        {it.alreadyManaged && <Badge tone="gray">Has manifest</Badge>}
                      </div>
                      <p className="text-[10px] text-white/30 truncate" title={it.path}>
                        {fileName(it.path)} · {it.fileCount} file{it.fileCount === 1 ? '' : 's'}
                        {kind ? ` · ${kind.hostLabel}, ${kind.label.replace(/\s*[(-].*$/, '')}` : ''}
                      </p>

                      {it.updatesToolId && !!it.changedFileNames?.length && (
                        <p className="text-[10px] text-blue-200/70 truncate" title={it.changedFileNames.join('\n')}>
                          Replaces: {it.changedFileNames.slice(0, 4).join(', ')}
                          {it.changedFileNames.length > 4 ? ` and ${it.changedFileNames.length - 4} more` : ''}
                        </p>
                      )}

                      {needsKind(it, r) && (
                        <KindSelect
                          hosts={hosts}
                          onPick={(key) => patch(i, { kindKey: key })}
                        />
                      )}

                      {it.split && !it.updatesToolId && (
                        <div className="flex items-center gap-2 pt-0.5">
                          <div className="flex rounded-md border border-white/10 overflow-hidden">
                            {(['package', 'split'] as const).map((m) => (
                              <button
                                key={m}
                                onClick={() => patch(i, { mode: m })}
                                className={`px-2 py-0.5 text-[10px] ${
                                  r.mode === m ? 'bg-blue-500/25 text-blue-200' : 'bg-white/[0.03] text-white/45 hover:bg-white/[0.08]'
                                }`}
                              >
                                {m === 'package' ? 'One package' : `${it.split?.length} separate tools`}
                              </button>
                            ))}
                          </div>
                          <span className="text-[10px] text-white/30">
                            {r.mode === 'package' ? 'They install together as one tool.' : 'Each script becomes its own tool.'}
                          </span>
                        </div>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>

            {placement === 'in-place' && (
              <p className="text-[10px] text-amber-300/70">
                The folder holding each item is added to your sources (untrusted until you trust it), and manifests are written there.
              </p>
            )}
            {chosen.length > 0 && (
              <p className="text-[11px] text-white/55">
                {label(total, updates)} · {moves === 0 ? 'move 0 files' : `move ${moves} file${moves === 1 ? '' : 's'} into their own folders`}
                {placement === 'copy' ? ' · your originals are not touched' : ''}
              </p>
            )}
            {error && <p className="text-xs text-red-400">{error}</p>}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-white/10">
          {done ? (
            <>
              {retry.length > 0 && (
                <button
                  onClick={retryFailed}
                  disabled={busy}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                >
                  {busy && <Loader2 size={12} className="animate-spin" />}
                  Try {retry.length} again
                </button>
              )}
              {onView && done.added.length > 0 && (
                <button
                  onClick={() => {
                    onView(done.added)
                    onClose(true)
                  }}
                  className="px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30"
                >
                  View added tools
                </button>
              )}
              <button
                onClick={() => onClose(true)}
                className="px-3 py-2 rounded-lg text-xs text-white/50 hover:text-white/80"
              >
                Close
              </button>
            </>
          ) : (
            <>
              <button onClick={() => onClose(false)} disabled={busy} className="px-3 py-2 rounded-lg text-xs text-white/50 hover:text-white/80">
                Cancel
              </button>
              <button
                onClick={submit}
                disabled={busy || chosen.length === 0 || blocked}
                title={blocked ? 'Pick the host app for the items marked "Not sure"' : undefined}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 disabled:opacity-40"
              >
                {busy && <Loader2 size={12} className="animate-spin" />}
                {label(total, updates)}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** Ids the review showed for this row, one per tool it will become. */
function expectedIdsOf(it: ImportAnalysis, r: RowState): string[] {
  return r.mode === 'split' && it.split ? it.split.map((s) => s.draft.manifest.id) : [it.draft.manifest.id]
}

/** Files that move into their own folders when the row stays where it is. */
function movesFor(it: ImportAnalysis, r: RowState): number {
  if (it.updatesToolId || it.alreadyManaged) return 0
  if (r.mode === 'split' && it.split) return it.split.filter((s) => !s.isZip).length
  return it.isFile && !it.isZip ? 1 : 0
}

/** The failed rows as new batch items. A failed script of a split row retries on its own; 'changed' rows must be reviewed again. */
function retryItems(sent: ImportBatchItem[], errors: ImportBatchRow[], analyses: ImportAnalysis[]): ImportBatchItem[] {
  const out: ImportBatchItem[] = []
  for (const e of errors) {
    if (e.code === 'changed') continue
    const row = sent.find((s) => s.path === e.path)
    if (row) {
      out.push({ ...row, expectedIds: undefined })
      continue
    }
    const parent = sent.find((s) => s.mode === 'split' && analyses.find((a) => a.path === s.path)?.split?.some((c) => c.path === e.path))
    const child = analyses.find((a) => a.path === parent?.path)?.split?.find((c) => c.path === e.path)
    if (parent && child) out.push({ path: child.path, kindKey: parent.kindKey, fingerprint: child.fingerprint })
  }
  return out
}

function label(total: number, updates: number): string {
  const parts: string[] = []
  if (total > 0) parts.push(`Add ${total} tool${total === 1 ? '' : 's'}`)
  if (updates > 0) parts.push(`${total > 0 ? 'update' : 'Update'} ${updates}`)
  return parts.join(' and ') || 'Add'
}

function summary(res: Done): string {
  const parts: string[] = []
  if (res.added.length) parts.push(`Added ${res.added.length} tool${res.added.length === 1 ? '' : 's'}`)
  if (res.updated.length) parts.push(`${parts.length ? 'updated' : 'Updated'} ${res.updated.length}`)
  return parts.length ? parts.join(', ') : 'Nothing was added'
}

function PlacementOption(props: { active: boolean; onClick: () => void; title: string; hint: string; disabled?: boolean }) {
  return (
    <button
      onClick={props.onClick}
      disabled={props.disabled}
      className={`text-left rounded-lg border px-3 py-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
        props.active ? 'bg-blue-500/15 border-blue-500/40' : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.07]'
      }`}
    >
      <p className="text-xs text-white/85">{props.title}</p>
      <p className="text-[10px] text-white/40 mt-0.5">{props.hint}</p>
    </button>
  )
}

const BADGE = {
  blue: 'bg-blue-500/15 text-blue-300 border-blue-500/25',
  amber: 'bg-amber-500/15 text-amber-300 border-amber-500/25',
  gray: 'bg-white/[0.06] text-white/45 border-white/10',
} as const

function Badge(props: { tone: keyof typeof BADGE; title?: string; children: React.ReactNode }) {
  return (
    <span title={props.title} className={`px-1.5 py-0.5 rounded border text-[10px] ${BADGE[props.tone]}`}>
      {props.children}
    </span>
  )
}

function KindSelect(props: { hosts: ReturnType<typeof listKindHosts>; onPick: (key: string) => void }) {
  return (
    <select
      defaultValue=""
      onChange={(e) => e.target.value && props.onPick(e.target.value)}
      className="rounded-md bg-white/[0.06] border border-red-500/30 px-2 py-1 text-[11px] text-white focus:outline-none"
    >
      <option value="">Not sure what this is. Pick the app…</option>
      {props.hosts.map((h) => (
        <optgroup key={h.id} label={h.label}>
          {kindsForHost(h.id).map((k) => (
            <option key={k.key} value={k.key}>
              {k.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  )
}

function ResultList(props: { title: string; tone: string; rows: Array<{ path: string; message?: string }> }) {
  if (props.rows.length === 0) return null
  return (
    <div>
      <p className={`text-[11px] font-medium ${props.tone}`}>{props.title}</p>
      <ul className="mt-1 space-y-1">
        {props.rows.map((r) => (
          <li key={r.path} className="text-[11px] text-white/60">
            <span className="text-white/80">{fileName(r.path)}</span>
            {r.message && <span className="text-white/40"> · {r.message}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

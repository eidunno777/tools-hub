import { CheckCircle2, Circle, X } from 'lucide-react'
import type { ChecklistItemId, OnboardingProgress } from '../hooks/useOnboardingProgress'

interface Props {
  progress: OnboardingProgress
  /** Item id -> handler for the item's button. Items without one show hint text only. */
  actions: Partial<Record<ChecklistItemId, () => void>>
  onDismiss: () => void
}

const COPY: Record<ChecklistItemId, { label: string; hint: string; button?: string }> = {
  source: { label: 'Add a team library', hint: 'Point Tools Hub at the folder or GitHub repo your team shares.', button: 'Add folder' },
  bring: {
    label: 'Bring your tools in',
    hint: 'Add the scripts and plugins you already have. Originals are copied, never moved, unless you choose otherwise.',
    button: 'Add tools',
  },
  install: { label: 'Install a tool', hint: 'Click Install on any tool below.' },
  ai: { label: 'Connect an AI assistant', hint: 'Let Cursor, Claude or Codex build tools for you.', button: 'Connect' },
  create: { label: 'Create your first tool', hint: 'Describe it, then paste the prompt into your AI app.', button: 'New tool' },
}

export function GetStartedCard({ progress, actions, onDismiss }: Props) {
  const doneCount = progress.items.filter((i) => i.done).length

  return (
    <section
      aria-label="Get started"
      className="mt-4 rounded-xl bg-blue-500/[0.06] border border-blue-500/20 px-4 py-3"
    >
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-white">{progress.allDone ? "You're all set" : 'Get started'}</h2>
        <span className="text-[10px] text-white/40">
          {doneCount} of {progress.items.length}
        </span>
        <button
          onClick={onDismiss}
          className="ml-auto p-1 rounded text-white/40 hover:text-white/80 hover:bg-white/10"
          title="Dismiss. You can bring it back with Re-run setup in Settings."
          aria-label="Dismiss"
        >
          <X size={14} />
        </button>
      </div>

      <ul className="mt-2 space-y-1.5">
        {progress.items.map((item) => {
          const copy = COPY[item.id]
          const action = actions[item.id]
          return (
            <li key={item.id} className="flex items-center gap-3">
              {item.done ? (
                <CheckCircle2 size={15} className="shrink-0 text-emerald-400" />
              ) : (
                <Circle size={15} className="shrink-0 text-white/25" />
              )}
              <div className="flex-1 min-w-0">
                <p className={`text-xs ${item.done ? 'text-white/40 line-through' : 'text-white/85'}`}>{copy.label}</p>
                {!item.done && <p className="text-[10px] text-white/40">{copy.hint}</p>}
              </div>
              {!item.done && action && copy.button && (
                <button
                  onClick={action}
                  className="shrink-0 px-3 py-1 rounded-lg bg-blue-500/20 border border-blue-500/30 text-[11px] text-blue-300 hover:bg-blue-500/30 transition-colors"
                >
                  {copy.button}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

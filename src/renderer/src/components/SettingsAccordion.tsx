import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

interface Props {
  title: string
  icon: ReactNode
  open: boolean
  onToggle: () => void
  /** Small pill shown next to the title, e.g. "2 set". */
  badge?: ReactNode
  tone?: 'default' | 'warn'
  children: ReactNode
}

/** One collapsible block in the Settings sidebar. Open state is owned by the parent so only one is open at a time. */
export function SettingsAccordion({ title, icon, open, onToggle, badge, tone = 'default', children }: Props) {
  const titleColor = tone === 'warn' ? 'text-amber-400/70' : 'text-white/50 group-hover:text-white/70'
  return (
    <section>
      <button
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center gap-2 text-left group"
      >
        {icon}
        <h3 className={`flex-1 text-[13px] font-semibold transition-colors ${titleColor}`}>
          {title}
        </h3>
        {badge}
        <ChevronDown size={13} className={`text-white/40 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        // Guide line under the icon nests the content beneath its accordion title
        <div className="mt-3 ml-[6px] pl-4 border-l border-white/[0.08]">{children}</div>
      )}
    </section>
  )
}

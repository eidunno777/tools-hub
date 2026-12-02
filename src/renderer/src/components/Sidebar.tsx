import { ArrowUpCircle, LayoutGrid, Settings } from 'lucide-react'
import { AppIcon } from '../lib/app-icons'
import type { CategoryInfo, ToolState } from '../../../shared/types'

interface SidebarProps {
  categories: CategoryInfo[]
  toolStates: ToolState[]
  selected: string | null
  onSelect: (categoryId: string | null) => void
  settingsOpen: boolean
  onToggleSettings: () => void
  /** Show only tools with a pending update. */
  updatesOnly: boolean
  onToggleUpdatesOnly: () => void
  updateCount: number
  /** Drawer rendered flush against the rail's right edge. */
  settingsPanel?: React.ReactNode
}

const labelCls =
  'min-w-0 text-left opacity-0 group-hover/sidebar:opacity-100 transition-opacity duration-150'

function Row({
  active,
  onClick,
  title,
  children
}: {
  active?: boolean
  onClick: () => void
  title: string
  children: React.ReactNode
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg transition-colors cursor-pointer ${
        active ? 'bg-white/[0.08]' : 'hover:bg-white/10'
      }`}
    >
      {children}
    </button>
  )
}

export function Sidebar({
  categories,
  toolStates,
  selected,
  onSelect,
  settingsOpen,
  onToggleSettings,
  updatesOnly,
  onToggleUpdatesOnly,
  updateCount,
  settingsPanel
}: SidebarProps) {
  const entries = categories
    .map((category) => ({
      category,
      count: toolStates.filter((t) => t.tool.category === category.id).length
    }))
    .filter((e) => e.count > 0)

  return (
    <div className="relative w-20 shrink-0 z-30">
      {settingsPanel}
      <nav
        className={`absolute inset-y-0 left-0 z-20 w-20 transition-[width] duration-200 overflow-hidden bg-[#0a0a0a] border-r border-white/10 flex flex-col px-2.5 py-4 gap-1.5 ${
          // Dropping the group while the drawer is open keeps the rail collapsed (no hover expand/labels)
          settingsOpen ? '' : 'group/sidebar hover:w-60 hover:shadow-2xl'
        }`}
      >
        <Row active={selected === null} onClick={() => onSelect(null)} title="All tools">
          <span className="flex items-center justify-center w-9 h-9 shrink-0 rounded-lg bg-white/[0.06] border border-white/10">
            <LayoutGrid size={16} className="text-white/60" />
          </span>
          <span className={labelCls}>
            <span className="block text-sm font-medium text-white whitespace-nowrap">All tools</span>
          </span>
        </Row>

        {(updateCount > 0 || updatesOnly) && (
          <Row
            active={updatesOnly}
            onClick={onToggleUpdatesOnly}
            title={updatesOnly ? 'Showing updates only (click to clear)' : 'Show tools with updates available'}
          >
            <span className="relative flex items-center justify-center w-9 h-9 shrink-0 rounded-lg bg-emerald-500/10 border border-emerald-500/25">
              <ArrowUpCircle size={16} className="text-emerald-300" />
              <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 flex items-center justify-center rounded-full bg-emerald-500/30 border border-emerald-400/30 text-[10px] leading-none text-emerald-100 group-hover/sidebar:opacity-0 transition-opacity">
                {updateCount}
              </span>
            </span>
            <span className={labelCls}>
              <span className="block text-sm font-medium text-white whitespace-nowrap">Updates available</span>
              <span className="block text-[11px] text-white/40 whitespace-nowrap">
                {updateCount} tool{updateCount === 1 ? '' : 's'}
              </span>
            </span>
          </Row>
        )}

        <div className="my-2 border-t border-white/[0.06]" />

        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden space-y-1.5 [scrollbar-width:none]">
          {entries.map(({ category, count }) => (
            <Row
              key={category.id}
              active={selected === category.id}
              onClick={() => onSelect(category.id)}
              title={`${category.name} (${count})`}
            >
              <span className="relative shrink-0">
                <AppIcon category={category} />
                <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 flex items-center justify-center rounded-full bg-blue-500/30 border border-blue-400/30 text-[10px] leading-none text-blue-200 group-hover/sidebar:opacity-0 transition-opacity">
                  {count}
                </span>
              </span>
              <span className={labelCls}>
                <span className="block text-sm font-medium text-white/90 whitespace-nowrap truncate">
                  {category.name}
                </span>
                <span className="block text-[11px] text-white/40 whitespace-nowrap">
                  {count} tool{count === 1 ? '' : 's'}
                </span>
              </span>
            </Row>
          ))}
        </div>

        <div className="border-t border-white/[0.06] pt-3">
          <Row active={settingsOpen} onClick={onToggleSettings} title="Settings">
            <span
              className={`relative flex items-center justify-center w-9 h-9 shrink-0 rounded-lg transition-all duration-150 ${
                settingsOpen
                  ? 'bg-blue-500/20 border border-blue-400/40 shadow-[0_0_16px_rgba(59,130,246,0.35)]'
                  : 'border border-transparent'
              }`}
            >
              <Settings
                size={18}
                className={`transition-colors ${settingsOpen ? 'text-blue-200' : 'text-white/60'}`}
              />
            </span>
            <span className={labelCls}>
              <span className="block text-sm font-medium text-white/80 whitespace-nowrap">Settings</span>
            </span>
          </Row>
        </div>
      </nav>
    </div>
  )
}

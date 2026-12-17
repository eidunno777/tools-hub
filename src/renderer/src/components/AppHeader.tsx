import { useEffect, useRef, useState } from 'react'
import { Plus, RefreshCw, FolderOpen, FileArchive, Search, X, ArrowUpCircle, Loader2 } from 'lucide-react'
import logoSvg from '../../../../logo/tools-hub-logo-rounded.svg'
import { HubConfig } from '../../../shared/hub.config'

interface AppHeaderProps {
  onRefresh: () => void
  onNewTool: () => void
  onAddExisting: (mode: 'files' | 'folder') => void
  /** Tools found without a manifest; shown as a header badge that scrolls to "Needs setup". */
  needsSetupCount?: number
  onShowNeedsSetup?: () => void
  search: string
  onSearchChange: (value: string) => void
  /** Number of tools with an update pending; the "Update all" button shows when > 0. */
  updateCount: number
  updatingAll: boolean
  onUpdateAll: () => void
}

export function AppHeader({
  onRefresh,
  onNewTool,
  onAddExisting,
  needsSetupCount = 0,
  onShowNeedsSetup,
  search,
  onSearchChange,
  updateCount,
  updatingAll,
  onUpdateAll,
}: AppHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [menuOpen])

  return (
    <div className="flex items-center justify-between pl-[22px] pr-6 py-3.5 border-b border-white/10 drag-region">
      <div className="flex items-center gap-3">
        <img src={logoSvg} alt="Logo" className="w-9 h-9 shrink-0" />
        <h1 className="text-lg font-semibold tracking-tight">{HubConfig.productName}</h1>
      </div>
      <div className="flex items-center gap-1 no-drag min-w-0">
        <div className="relative mr-1 min-w-0">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-white/30 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onSearchChange('')
            }}
            placeholder="Search tools"
            aria-label="Search tools"
            className="w-36 sm:w-48 rounded-lg bg-white/[0.06] border border-white/10 pl-8 pr-7 py-1.5 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-blue-400/50"
          />
          {search && (
            <button
              onClick={() => onSearchChange('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-white/40 hover:text-white/80"
              title="Clear search"
            >
              <X size={12} />
            </button>
          )}
        </div>
        {updateCount > 0 && (
          <button
            onClick={onUpdateAll}
            disabled={updatingAll}
            className="flex items-center gap-1.5 px-2 py-1 mr-1 rounded-lg bg-emerald-500/15 border border-emerald-500/25 text-[11px] text-emerald-200 hover:bg-emerald-500/25 transition-colors disabled:opacity-60 whitespace-nowrap"
            title="Install every pending tool update, one after another"
          >
            {updatingAll ? <Loader2 size={12} className="animate-spin" /> : <ArrowUpCircle size={12} />}
            {updatingAll ? 'Updating…' : `Update all (${updateCount})`}
          </button>
        )}
        {needsSetupCount > 0 && (
          <button
            onClick={onShowNeedsSetup}
            className="px-2 py-1 mr-1 rounded-lg bg-amber-500/15 border border-amber-500/25 text-[11px] text-amber-200 hover:bg-amber-500/25 transition-colors"
            title="Tools found in your folders that still need a manifest"
          >
            {needsSetupCount} need{needsSetupCount === 1 ? 's' : ''} setup
          </button>
        )}
        <button
          onClick={onRefresh}
          className="p-2 rounded-lg hover:bg-white/10 transition-colors"
          title="Refresh"
        >
          <RefreshCw size={16} className="text-white/60" />
        </button>
        <div className="relative ml-1" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="p-2 rounded-lg bg-blue-500/15 border border-blue-500/25 text-blue-300 hover:bg-blue-500/25 transition-colors"
            title="Create a tool or add existing ones"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <Plus size={16} />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 z-40 w-52 rounded-lg bg-[#171717] border border-white/10 shadow-xl py-1">
              <button
                onClick={() => {
                  setMenuOpen(false)
                  onNewTool()
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white/70 hover:bg-white/10"
              >
                <Plus size={13} /> New tool
              </button>
              <div className="my-1 border-t border-white/[0.06]" />
              <button
                onClick={() => {
                  setMenuOpen(false)
                  onAddExisting('folder')
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white/70 hover:bg-white/10"
              >
                <FolderOpen size={13} /> Add existing tools…
              </button>
              <button
                onClick={() => {
                  setMenuOpen(false)
                  onAddExisting('files')
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white/70 hover:bg-white/10"
              >
                <FileArchive size={13} /> Add files or zip…
              </button>
              <p className="px-3 pt-1.5 pb-1 text-[10px] text-white/30">Pick a folder of scripts, or drag &amp; drop anything onto Tools Hub</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

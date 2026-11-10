import { useEffect, useRef, useState } from 'react'
import { Plus, RefreshCw, Settings, Upload, FolderOpen, FileArchive } from 'lucide-react'
import logoSvg from '../../../../logo/tools-hub-logo-rounded.svg'
import { HubConfig } from '../../../shared/hub.config'

interface AppHeaderProps {
  onRefresh: () => void
  onOpenSettings: () => void
  onNewTool: () => void
  onAddExisting: (mode: 'files' | 'folder') => void
  /** Tools found without a manifest; shown as a header badge that scrolls to "Needs setup". */
  needsSetupCount?: number
  onShowNeedsSetup?: () => void
}

export function AppHeader({
  onRefresh,
  onOpenSettings,
  onNewTool,
  onAddExisting,
  needsSetupCount = 0,
  onShowNeedsSetup,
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
    <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 drag-region">
      <div className="flex items-center gap-2.5">
        <img src={logoSvg} alt="Logo" className="w-6 h-6" />
        <h1 className="text-lg font-semibold tracking-tight">{HubConfig.productName}</h1>
      </div>
      <div className="flex items-center gap-1 no-drag">
        {needsSetupCount > 0 && (
          <button
            onClick={onShowNeedsSetup}
            className="px-2 py-1 mr-1 rounded-lg bg-amber-500/15 border border-amber-500/25 text-[11px] text-amber-200 hover:bg-amber-500/25 transition-colors"
            title="Tools found in your folders that still need a manifest"
          >
            {needsSetupCount} need{needsSetupCount === 1 ? 's' : ''} setup
          </button>
        )}
        <div className="relative" ref={menuRef}>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs text-white/70 hover:bg-white/10 transition-colors"
            title="Add a tool you already have (or drop it on this window)"
          >
            <Upload size={13} />
            Add existing
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 z-40 w-48 rounded-lg bg-[#171717] border border-white/10 shadow-xl py-1">
              <button
                onClick={() => {
                  setMenuOpen(false)
                  onAddExisting('folder')
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white/70 hover:bg-white/10"
              >
                <FolderOpen size={13} /> Folder…
              </button>
              <button
                onClick={() => {
                  setMenuOpen(false)
                  onAddExisting('files')
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white/70 hover:bg-white/10"
              >
                <FileArchive size={13} /> Files or zip…
              </button>
            </div>
          )}
        </div>
        <button
          onClick={onNewTool}
          className="flex items-center gap-1 px-2.5 py-1.5 mx-1 rounded-lg bg-blue-500/15 border border-blue-500/25 text-xs text-blue-300 hover:bg-blue-500/25 transition-colors"
          title="Create a new tool"
        >
          <Plus size={13} />
          New tool
        </button>
        <button
          onClick={onRefresh}
          className="p-2 rounded-lg hover:bg-white/10 transition-colors"
          title="Refresh"
        >
          <RefreshCw size={16} className="text-white/60" />
        </button>
        <button
          onClick={onOpenSettings}
          className="p-2 rounded-lg hover:bg-white/10 transition-colors"
          title="Settings"
        >
          <Settings size={16} className="text-white/60" />
        </button>
      </div>
    </div>
  )
}

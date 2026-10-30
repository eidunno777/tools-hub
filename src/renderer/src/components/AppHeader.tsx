import { RefreshCw, Settings } from 'lucide-react'
import logoSvg from '../../../../logo/EWL Tools Manager Logo Rounded.svg'
import { HubConfig } from '../../../shared/hub.config'

interface AppHeaderProps {
  onRefresh: () => void
  onOpenSettings: () => void
}

export function AppHeader({ onRefresh, onOpenSettings }: AppHeaderProps) {
  return (
    <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 drag-region">
      <div className="flex items-center gap-2.5">
        <img src={logoSvg} alt="Logo" className="w-6 h-6" />
        <h1 className="text-lg font-semibold tracking-tight">{HubConfig.productName}</h1>
      </div>
      <div className="flex items-center gap-1 no-drag">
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

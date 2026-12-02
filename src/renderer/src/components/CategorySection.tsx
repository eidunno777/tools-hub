import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { ToolCard } from './ToolCard'
import { AppIcon } from '../lib/app-icons'
import type { CategoryInfo, ToolState, DetectedApps } from '../../../shared/types'

interface CategorySectionProps {
  category: CategoryInfo
  tools: ToolState[]
  detectedApps: DetectedApps | null
  appVersion: string
  onInstall: (toolId: string, appPath?: string) => void
  onUninstall: (toolId: string, appPath?: string) => void
}

export function CategorySection({
  category,
  tools,
  detectedApps,
  appVersion,
  onInstall,
  onUninstall
}: CategorySectionProps) {
  const [isOpen, setIsOpen] = useState(true)

  return (
    <div className="mt-4">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 w-full py-2 px-1 text-left group"
      >
        <ChevronDown
          size={16}
          className={`text-white/40 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`}
        />
        <AppIcon category={category} size={24} />
        <span
          className="text-sm font-semibold text-white"
        >
          {category.name}
        </span>
        <span className="text-xs text-white/30">({tools.length})</span>
      </button>

      {isOpen && (
        <div className="space-y-2 ml-1">
          {tools.map((toolState) => (
            <ToolCard
              key={toolState.tool.id}
              toolState={toolState}
              detectedApps={detectedApps}
              categoryColor={category.color}
              appVersion={appVersion}
              onInstall={onInstall}
              onUninstall={onUninstall}
            />
          ))}
        </div>
      )}
    </div>
  )
}

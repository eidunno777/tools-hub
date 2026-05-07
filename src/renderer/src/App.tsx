import { Toaster } from 'sonner'
import { AppHeader } from './components/AppHeader'
import { CategorySection } from './components/CategorySection'
import { useTools } from './hooks/useTools'

export default function App() {
  const { catalog, toolStates, detectedApps, loading, refresh, installTool, uninstallTool } = useTools()

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen" style={{ background: '#000000' }}>
        <div className="text-white/60 text-sm">Loading tools...</div>
      </div>
    )
  }

  const categories = catalog?.categories || []

  return (
    <div className="h-screen flex flex-col text-white" style={{ background: '#000000' }}>
      <AppHeader onRefresh={refresh} />
      <div className="flex-1 overflow-y-auto px-4 pb-6">
        {categories.map((category) => {
          const categoryTools = toolStates.filter((t) => t.tool.category === category.id)
          if (categoryTools.length === 0) return null
          return (
            <CategorySection
              key={category.id}
              category={category}
              tools={categoryTools}
              detectedApps={detectedApps}
              onInstall={installTool}
              onUninstall={uninstallTool}
            />
          )
        })}
        {categories.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-white/30">
            <p className="text-sm">No tools in catalog</p>
            <p className="text-xs mt-1">Run npm run build-catalog to generate</p>
          </div>
        )}
      </div>
      <Toaster position="bottom-right" theme="dark" />
    </div>
  )
}

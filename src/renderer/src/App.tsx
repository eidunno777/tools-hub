import { useState, useEffect } from 'react'
import { Toaster } from 'sonner'
import { AppHeader } from './components/AppHeader'
import { CategorySection } from './components/CategorySection'
import { UpdateBanner } from './components/UpdateBanner'
import { useTools } from './hooks/useTools'

export default function App() {
  const { catalog, toolStates, detectedApps, loading, refresh, installTool, uninstallTool } = useTools()
  const [appVersion, setAppVersion] = useState<string>('')

  useEffect(() => {
    window.api.getAppVersion().then(setAppVersion).catch(() => {})
  }, [])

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
      <UpdateBanner />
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
              appVersion={appVersion}
              onInstall={installTool}
              onUninstall={uninstallTool}
            />
          )
        })}
        {categories.length === 0 && (
          <div className="flex flex-col items-center justify-center py-20 text-white/30">
            <p className="text-sm">No tools in catalog</p>
          </div>
        )}
      </div>
      {appVersion && (
        <div className="px-4 py-1.5 text-right text-white/20 text-[10px] border-t border-white/[0.04]">
          v{appVersion}
        </div>
      )}
      <Toaster position="bottom-right" theme="dark" />
    </div>
  )
}

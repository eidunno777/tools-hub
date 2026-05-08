import { ipcMain, BrowserWindow, shell, app } from 'electron'
import { readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { detectApps } from './services/app-detector'
import { checkInstallStatus, checkPerVersionStatus } from './services/install-detector'
import { installTool } from './services/tool-installer'
import { uninstallTool } from './services/tool-uninstaller'
import { scanForManifests } from './services/catalog-scanner'
import { expandPath } from './services/path-resolver'
import type { Catalog, DetectedApps } from '../shared/types'

let catalog: Catalog | null = null
let detectedApps: DetectedApps | null = null

function loadCatalog(): Catalog {
  if (catalog) return catalog

  // Load bundled catalog as the base (provides categories, toolsBasePath, etc.)
  const catalogPath = app.isPackaged
    ? join(process.resourcesPath, 'catalog.json')
    : join(app.getAppPath(), 'catalog.json')

  let base: Catalog
  if (existsSync(catalogPath)) {
    base = JSON.parse(readFileSync(catalogPath, 'utf-8'))
  } else {
    base = {
      catalogVersion: '1.0.0',
      generatedAt: new Date().toISOString(),
      remoteCatalogUrl: '',
      toolsBasePath: {
        windows: 'G:\\Shared drives\\HzOS_Active Workstreams\\Global_Assets\\Tools',
        mac: '/Volumes/GoogleDrive/Shared drives/HzOS_Active Workstreams/Global_Assets/Tools'
      },
      categories: [
        { id: 'ae', name: 'After Effects', icon: 'film', color: '#9999FF' },
        { id: 'c4d', name: 'Cinema 4D', icon: 'box', color: '#56CCF2' },
        { id: 'figma', name: 'Figma', icon: 'pen-tool', color: '#A259FF' },
        { id: 'os', name: 'OS Tools', icon: 'monitor', color: '#4ECDC4' }
      ],
      tools: []
    }
  }

  // Scan the shared drive for tool.manifest.json files
  if (base.toolsBasePath) {
    const rawToolsDir =
      process.platform === 'win32'
        ? base.toolsBasePath.windows
        : base.toolsBasePath.mac

    const toolsDir = expandPath(rawToolsDir)

    if (toolsDir && existsSync(toolsDir)) {
      const scannedTools = scanForManifests(toolsDir)
      // Merge: scanned tools override bundled tools with the same id
      const toolMap = new Map(base.tools.map((t) => [t.id, t]))
      for (const tool of scannedTools) {
        toolMap.set(tool.id, tool)
      }
      base.tools = Array.from(toolMap.values())
    }
  }

  catalog = base
  return catalog
}

export function registerIpcHandlers(): void {
  ipcMain.handle('get-catalog', async () => {
    return loadCatalog()
  })

  ipcMain.handle('get-detected-apps', async () => {
    if (!detectedApps) {
      detectedApps = detectApps()
    }
    return detectedApps
  })

  ipcMain.handle('check-install-status', async (_, toolId: string) => {
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return 'not_installed'

    if (!detectedApps) {
      detectedApps = detectApps()
    }

    return checkInstallStatus(tool, detectedApps, cat)
  })

  ipcMain.handle('check-per-version-status', async (_, toolId: string) => {
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return {}

    if (!detectedApps) {
      detectedApps = detectApps()
    }

    return checkPerVersionStatus(tool, detectedApps, cat)
  })

  ipcMain.handle('install-tool', async (event, toolId: string, appPath?: string) => {
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return { success: false, error: 'Tool not found' }

    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return { success: false, error: 'No window found' }

    return installTool(tool, appPath, window, cat)
  })

  ipcMain.handle('uninstall-tool', async (_, toolId: string, appPath?: string) => {
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return { success: false, error: 'Tool not found' }

    return uninstallTool(tool, appPath)
  })

  ipcMain.handle('open-url', async (_, url: string) => {
    await shell.openExternal(url)
  })

  ipcMain.handle('refresh-catalog', async () => {
    catalog = null
    detectedApps = null
    return loadCatalog()
  })
}

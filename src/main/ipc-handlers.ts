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
        windows: 'G:\\My Drive\\Tools\\EWL-Tools-Manager',
        mac: '~/Library/CloudStorage/GoogleDrive-*/My Drive/Tools/EWL-Tools-Manager'
      },
      categories: [
        { id: 'ae', name: 'After Effects', icon: 'film', color: '#9999FF' },
        { id: 'c4d', name: 'Cinema 4D', icon: 'box', color: '#56CCF2' },
        { id: 'figma', name: 'Figma', icon: 'pen-tool', color: '#A259FF' },
        { id: 'houdini', name: 'Houdini', icon: 'box', color: '#FF6A00' },
        { id: 'os', name: 'OS Tools', icon: 'monitor', color: '#4ECDC4' }
      ],
      tools: []
    }
  }

  catalog = base

  // Schedule a NON-BLOCKING Drive scan to discover tools that aren't
  // already declared in catalog.json. This used to run synchronously
  // here, but Google Drive Streaming throttles `readdirSync` after a
  // few calls and the whole UI would hang on "Loading tools…" for
  // minutes (or forever). Now the first launch always uses the
  // bundled catalog, and the scan merges results in once it finishes
  // — visible after the user clicks Refresh, or on next launch.
  if (!scanInFlight) {
    scanInFlight = true
    queueMicrotask(() => {
      mergeDriveScannedTools(base, true).finally(() => {
        scanInFlight = false
      })
    })
  }

  return catalog
}

let scanInFlight = false

/**
 * Run the Drive scan in the background and merge any newly-discovered
 * manifests into the cached catalog. Failures and timeouts are
 * swallowed — the bundled catalog is always the source of truth for
 * the initial render.
 */
async function mergeDriveScannedTools(base: Catalog, notify = false): Promise<void> {
  if (!base.toolsBasePath) return
  const rawToolsDir =
    process.platform === 'win32'
      ? base.toolsBasePath.windows
      : base.toolsBasePath.mac
  const toolsDir = expandPath(rawToolsDir)
  if (!toolsDir || !existsSync(toolsDir)) return

  try {
    // Hard timeout: if Drive Streaming throttles us, drop the scan
    // entirely rather than wedging the cache.
    const scan = new Promise<ReturnType<typeof scanForManifests>>((resolve) => {
      // Yield first so we don't block the event loop on this tick.
      setImmediate(() => {
        try {
          resolve(scanForManifests(toolsDir))
        } catch {
          resolve([])
        }
      })
    })
    const timeout = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), 8000)
    )
    const scannedTools = await Promise.race([scan, timeout])
    if (!scannedTools) {
      console.warn('[catalog] Drive scan timed out — keeping bundled catalog')
      return
    }

    const toolMap = new Map(base.tools.map((t) => [t.id, t]))
    for (const tool of scannedTools) toolMap.set(tool.id, tool)
    base.tools = Array.from(toolMap.values())
    catalog = base
    console.log(`[catalog] Drive scan merged ${scannedTools.length} tool(s)`)
    // Tell the renderer so it can show the full list without a manual Refresh.
    if (notify) {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('catalog-updated')
      }
    }
  } catch (err) {
    console.warn('[catalog] Drive scan failed:', err)
  }
}

export function registerIpcHandlers(): void {
  ipcMain.handle('get-catalog', async () => {
    const t0 = Date.now()
    const c = loadCatalog()
    console.log(`[ipc] get-catalog: ${Date.now() - t0}ms, ${c.tools.length} tools`)
    return c
  })

  ipcMain.handle('get-detected-apps', async () => {
    const t0 = Date.now()
    if (!detectedApps) {
      detectedApps = detectApps()
    }
    console.log(`[ipc] get-detected-apps: ${Date.now() - t0}ms`)
    return detectedApps
  })

  ipcMain.handle('check-install-status', async (_, toolId: string) => {
    const t0 = Date.now()
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return 'not_installed'

    if (!detectedApps) {
      detectedApps = detectApps()
    }

    const result = checkInstallStatus(tool, detectedApps, cat)
    console.log(`[ipc] check-install-status(${toolId}): ${Date.now() - t0}ms => ${result}`)
    return result
  })

  ipcMain.handle('check-per-version-status', async (_, toolId: string) => {
    const t0 = Date.now()
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return {}

    if (!detectedApps) {
      detectedApps = detectApps()
    }

    const result = checkPerVersionStatus(tool, detectedApps, cat)
    console.log(`[ipc] check-per-version-status(${toolId}): ${Date.now() - t0}ms`)
    return result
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
    const cat = loadCatalog()
    // refresh is the explicit "give me fresh results" signal, so wait
    // for the Drive scan instead of returning before it finishes.
    if (cat.toolsBasePath) {
      await mergeDriveScannedTools(cat)
    }
    return catalog ?? cat
  })
}

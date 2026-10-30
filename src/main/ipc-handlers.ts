import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { expandPath } from './services/path-resolver'
import { scanForManifests } from './services/catalog-scanner'
import { installTool } from './services/tool-installer'
import { checkInstallStatus, checkPerVersionStatus } from './services/install-detector'
import { detectApps } from './services/app-detector'
import { uninstallTool } from './services/tool-uninstaller'
import { checkForUpdate, downloadAndInstallUpdate } from './services/app-updater'
import type { Catalog, ToolManifest, CategoryInfo, DetectedApps } from '../shared/types'

// ─── Config ───────────────────────────────────────────────────────────────────

const SCAN_TIMEOUT_MS = 30_000
const RESCAN_INTERVAL_MS = 5 * 60 * 1000

// ─── State ────────────────────────────────────────────────────────────────────

let catalog: Catalog | null = null
let detectedApps: DetectedApps | null = null
let scanInFlight = false
let rescanTimer: ReturnType<typeof setInterval> | null = null

// ─── Disk cache ───────────────────────────────────────────────────────────────

interface CatalogCache {
  tools: ToolManifest[]
  categories: CategoryInfo[]
  scannedAt: string
}

function getCachePath(): string {
  return join(app.getPath('userData'), 'catalog-cache.json')
}

function loadCache(): CatalogCache | null {
  try {
    const p = getCachePath()
    if (!existsSync(p)) return null
    return JSON.parse(readFileSync(p, 'utf-8')) as CatalogCache
  } catch {
    return null
  }
}

function saveCache(tools: ToolManifest[], categories: CategoryInfo[]): void {
  try {
    writeFileSync(
      getCachePath(),
      JSON.stringify({ tools, categories, scannedAt: new Date().toISOString() }, null, 2)
    )
  } catch (err) {
    console.warn('[catalog] Failed to write cache:', err)
  }
}

// ─── Bundled base ─────────────────────────────────────────────────────────────

let _bundledBase: Catalog | null = null

function getBundledBase(): Catalog {
  if (_bundledBase) return _bundledBase

  const catalogPath = app.isPackaged
    ? join(process.resourcesPath, 'catalog.json')
    : join(app.getAppPath(), 'catalog.json')

  if (existsSync(catalogPath)) {
    try {
      _bundledBase = JSON.parse(readFileSync(catalogPath, 'utf-8')) as Catalog
      return _bundledBase
    } catch {
      /* fall through to hardcoded defaults */
    }
  }

  _bundledBase = {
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
  return _bundledBase
}

// ─── URL safety ───────────────────────────────────────────────────────────────

/**
 * Only allow https: URLs to be opened externally or used as download
 * sources. This prevents file:, shell:, and custom-protocol abuse.
 */
function isSafeUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

// ─── Catalog loading ──────────────────────────────────────────────────────────

function loadCatalog(): Catalog {
  if (catalog) return catalog

  const bundled = getBundledBase()
  const cache = loadCache()

  if (cache && cache.tools.length > 0) {
    // Use last good Drive scan as initial state (fast path on subsequent launches)
    catalog = {
      ...bundled,
      tools: cache.tools,
      categories: cache.categories.length ? cache.categories : bundled.categories
    }
    console.log(`[catalog] Loaded ${cache.tools.length} tools from cache (${cache.scannedAt})`)
  } else {
    // First-ever launch: fall back to bundled tools list until Drive scan completes
    catalog = { ...bundled }
    console.log(`[catalog] No cache found — using bundled fallback (${bundled.tools.length} tools)`)
  }

  // Kick off background Drive scan immediately; results push via catalog-updated
  triggerBackgroundScan()

  return catalog
}

// ─── Background Drive scan ────────────────────────────────────────────────────

function triggerBackgroundScan(): void {
  if (scanInFlight) return
  scanInFlight = true
  queueMicrotask(() => {
    runDriveScan(true).finally(() => {
      scanInFlight = false
    })
  })
}

async function runDriveScan(notify = false): Promise<void> {
  const base = getBundledBase()
  if (!base.toolsBasePath) return

  const rawToolsDir =
    process.platform === 'win32' ? base.toolsBasePath.windows : base.toolsBasePath.mac
  const toolsDir = expandPath(rawToolsDir)
  if (!toolsDir || !existsSync(toolsDir)) {
    console.warn('[catalog] Drive path not found:', rawToolsDir)
    return
  }

  try {
    const t0 = Date.now()

    // scanForManifests is now async (uses fs/promises), so the timeout race
    // can actually fire if the Drive is slow or unresponsive.
    const scan = scanForManifests(toolsDir)
    const timeout = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), SCAN_TIMEOUT_MS)
    )

    const scannedTools = await Promise.race([scan, timeout])
    if (!scannedTools) {
      console.warn(`[catalog] Drive scan timed out after ${SCAN_TIMEOUT_MS}ms — keeping current catalog`)
      return
    }

    console.log(`[catalog] Drive scan: ${scannedTools.length} tools in ${Date.now() - t0}ms`)

    // Read optional categories.json from Drive root
    const driveCategories = readDriveCategories(toolsDir)

    // Build final category map: bundled defaults → Drive overrides → auto-generated for unknowns
    const catMap = new Map<string, CategoryInfo>(
      (base.categories || []).map((c) => [c.id, c])
    )
    for (const c of driveCategories) catMap.set(c.id, c)
    for (const tool of scannedTools) {
      if (tool.category && !catMap.has(tool.category)) {
        catMap.set(tool.category, {
          id: tool.category as CategoryInfo['id'],
          name: tool.category.charAt(0).toUpperCase() + tool.category.slice(1),
          icon: 'box',
          color: '#888888'
        })
      }
    }
    const finalCategories = Array.from(catMap.values())

    // Scanned tools fully replace the list — deleted tools disappear on next scan
    if (catalog) {
      catalog.tools = scannedTools
      catalog.categories = finalCategories
    }

    saveCache(scannedTools, finalCategories)

    if (notify) {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('catalog-updated')
      }
    }
  } catch (err) {
    console.warn('[catalog] Drive scan failed:', err)
  }
}

function readDriveCategories(toolsDir: string): CategoryInfo[] {
  const catPath = join(toolsDir, 'categories.json')
  if (!existsSync(catPath)) return []
  try {
    return JSON.parse(readFileSync(catPath, 'utf-8')) as CategoryInfo[]
  } catch {
    console.warn('[catalog] Failed to parse categories.json from Drive')
    return []
  }
}

// ─── IPC handlers ─────────────────────────────────────────────────────────────

export function registerIpcHandlers(): void {
  ipcMain.handle('get-catalog', async () => {
    const t0 = Date.now()
    const c = loadCatalog()
    console.log(`[ipc] get-catalog: ${Date.now() - t0}ms, ${c.tools.length} tools`)
    return c
  })

  ipcMain.handle('get-detected-apps', async () => {
    const t0 = Date.now()
    if (!detectedApps) detectedApps = detectApps()
    console.log(`[ipc] get-detected-apps: ${Date.now() - t0}ms`)
    return detectedApps
  })

  ipcMain.handle('check-install-status', async (_, toolId: string) => {
    const t0 = Date.now()
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return 'not_installed'
    if (!detectedApps) detectedApps = detectApps()
    const result = checkInstallStatus(tool, detectedApps, cat)
    console.log(`[ipc] check-install-status(${toolId}): ${Date.now() - t0}ms => ${result}`)
    return result
  })

  ipcMain.handle('check-per-version-status', async (_, toolId: string) => {
    const t0 = Date.now()
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return {}
    if (!detectedApps) detectedApps = detectApps()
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
    if (!isSafeUrl(url)) {
      console.warn('[ipc] open-url rejected non-https URL:', url)
      return
    }
    await shell.openExternal(url)
  })

  ipcMain.handle('refresh-catalog', async () => {
    // Reset state so the next get-catalog call re-reads from cache/bundled.
    catalog = null
    detectedApps = null
    // Re-populate from cache so the UI isn't blank while the scan runs.
    loadCatalog()
    // Wait for a fresh Drive scan (notify=true so the renderer updates).
    // Do NOT also call triggerBackgroundScan() here — loadCatalog() already
    // queued one via triggerBackgroundScan(). Cancel that and await directly.
    scanInFlight = true
    try {
      await runDriveScan(true)
    } finally {
      scanInFlight = false
    }
    return catalog
  })

  // ─── App update IPC ──────────────────────────────────────────────────────

  ipcMain.handle('get-app-version', () => app.getVersion())

  ipcMain.handle('check-app-update', async () => {
    return checkForUpdate()
  })

  ipcMain.handle('install-app-update', async (_, downloadUrl: string, version: string) => {
    if (!isSafeUrl(downloadUrl)) {
      return { success: false, error: 'Update URL must use https' }
    }
    return downloadAndInstallUpdate(downloadUrl, version)
  })

  // ─── Periodic background rescan (every 5 min) ────────────────────────────

  if (!rescanTimer) {
    rescanTimer = setInterval(() => {
      triggerBackgroundScan()
    }, RESCAN_INTERVAL_MS)
    // Prevent the timer from blocking process exit
    rescanTimer.unref?.()
  }
}

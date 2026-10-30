import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join, basename } from 'path'
import { expandPath } from './services/path-resolver'
import { scanForManifests } from './services/catalog-scanner'
import { installTool } from './services/tool-installer'
import { checkInstallStatus, checkPerVersionStatus } from './services/install-detector'
import { detectApps } from './services/app-detector'
import { uninstallTool } from './services/tool-uninstaller'
import { checkForUpdate, downloadAndInstallUpdate } from './services/app-updater'
import { loadSettings, saveSettings } from './services/settings-store'
import { expandPath as resolveGlob } from './services/path-resolver'
import { HubConfig } from '../shared/hub.config'
import type { Catalog, ToolManifest, CategoryInfo, DetectedApps } from '../shared/types'
import type { HubSettings, ToolSource } from '../shared/settings-types'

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

function isSafeUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

// ─── Source resolution ────────────────────────────────────────────────────────

/**
 * Resolve the active scan paths.
 *
 * Priority:
 *   1. Enabled sources from settings.json
 *   2. Legacy fallback: toolsBasePath from catalog.json (for users who haven't
 *      run onboarding yet). This keeps the app working after an update.
 */
function resolveSourcePaths(): string[] {
  const settings = loadSettings()
  const active = settings.sources.filter((s) => s.enabled && s.type === 'folder')

  if (active.length > 0) {
    return active.map((s) => s.path).filter((p) => existsSync(p))
  }

  // Legacy fallback: use catalog.json's toolsBasePath
  const base = getBundledBase()
  const rawPath =
    process.platform === 'win32'
      ? base.toolsBasePath?.windows ?? HubConfig.defaultSourcePaths.windows
      : base.toolsBasePath?.mac ?? HubConfig.defaultSourcePaths.mac

  const resolved = expandPath(rawPath)
  return resolved && existsSync(resolved) ? [resolved] : []
}

/**
 * Auto-detect candidate source paths for first-run onboarding.
 * Returns an array of absolute paths that exist on this machine.
 */
export function detectDefaultSources(): ToolSource[] {
  const candidates: ToolSource[] = []

  const defaultPaths =
    process.platform === 'win32'
      ? [HubConfig.defaultSourcePaths.windows]
      : [HubConfig.defaultSourcePaths.mac]

  for (const raw of defaultPaths) {
    const resolved = resolveGlob(raw)
    if (resolved && existsSync(resolved)) {
      candidates.push({
        id: slugify(resolved),
        type: 'folder',
        path: resolved,
        label: basename(resolved),
        enabled: true,
      })
    }
  }

  return candidates
}

function slugify(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').toLowerCase().slice(-40)
}

// ─── Catalog loading ──────────────────────────────────────────────────────────

function loadCatalog(): Catalog {
  if (catalog) return catalog

  const bundled = getBundledBase()
  const cache = loadCache()

  if (cache && cache.tools.length > 0) {
    catalog = {
      ...bundled,
      tools: cache.tools,
      categories: cache.categories.length ? cache.categories : bundled.categories
    }
    console.log(`[catalog] Loaded ${cache.tools.length} tools from cache (${cache.scannedAt})`)
  } else {
    catalog = { ...bundled }
    console.log(`[catalog] No cache found — using bundled fallback (${bundled.tools.length} tools)`)
  }

  triggerBackgroundScan()
  return catalog
}

// ─── Background scan ──────────────────────────────────────────────────────────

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
  const sourcePaths = resolveSourcePaths()

  if (sourcePaths.length === 0) {
    console.warn('[catalog] No source paths configured or found — skipping scan')
    return
  }

  try {
    const t0 = Date.now()

    // Scan all sources concurrently, with a shared timeout.
    const scanPromise = Promise.all(
      sourcePaths.map((dir) => scanForManifests(dir))
    ).then((results) => results.flat())

    const timeout = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), SCAN_TIMEOUT_MS)
    )

    const scannedTools = await Promise.race([scanPromise, timeout])
    if (!scannedTools) {
      console.warn(`[catalog] Scan timed out after ${SCAN_TIMEOUT_MS}ms — keeping current catalog`)
      return
    }

    // De-duplicate by tool id (later sources win if id collides)
    const toolMap = new Map<string, ToolManifest>()
    for (const tool of scannedTools) toolMap.set(tool.id, tool)
    const tools = Array.from(toolMap.values())

    console.log(`[catalog] Scan: ${tools.length} tools from ${sourcePaths.length} source(s) in ${Date.now() - t0}ms`)

    const bundled = getBundledBase()

    // Build category map: bundled defaults → per-source hub.json overrides → auto-generated
    const catMap = new Map<string, CategoryInfo>(
      (bundled.categories || []).map((c) => [c.id, c])
    )
    for (const dir of sourcePaths) {
      const driveCategories = readSourceCategories(dir)
      for (const c of driveCategories) catMap.set(c.id, c)
    }
    for (const tool of tools) {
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

    if (catalog) {
      catalog.tools = tools
      catalog.categories = finalCategories
    }

    saveCache(tools, finalCategories)

    if (notify) {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('catalog-updated')
      }
    }
  } catch (err) {
    console.warn('[catalog] Scan failed:', err)
  }
}

/** Read categories from hub.json (preferred) or categories.json (legacy). */
function readSourceCategories(sourceDir: string): CategoryInfo[] {
  for (const name of ['hub.json', 'categories.json']) {
    const p = join(sourceDir, name)
    if (!existsSync(p)) continue
    try {
      const raw = JSON.parse(readFileSync(p, 'utf-8'))
      // hub.json may have { label, categories: [...] }; categories.json is a bare array
      const arr = Array.isArray(raw) ? raw : (raw.categories ?? [])
      return arr as CategoryInfo[]
    } catch {
      console.warn(`[catalog] Failed to parse ${name} in ${sourceDir}`)
    }
  }
  return []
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
    if (!detectedApps) {
      const settings = loadSettings()
      detectedApps = detectApps(settings.hostOverrides)
    }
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
    catalog = null
    detectedApps = null
    loadCatalog() // re-populate from cache so the UI isn't blank
    // Run one fresh scan and notify the renderer when done
    scanInFlight = true
    try {
      await runDriveScan(true)
    } finally {
      scanInFlight = false
    }
    return catalog
  })

  // ─── Settings IPC ────────────────────────────────────────────────────────

  ipcMain.handle('get-settings', (): HubSettings => {
    return loadSettings()
  })

  ipcMain.handle('set-settings', (_, settings: HubSettings): HubSettings => {
    saveSettings(settings)
    // Invalidate catalog and detected-apps cache so changes take effect
    catalog = null
    detectedApps = null
    return settings
  })

  ipcMain.handle('detect-default-sources', (): ToolSource[] => {
    return detectDefaultSources()
  })

  ipcMain.handle('open-folder-dialog', async (event): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory'],
      title: 'Select Tools Folder',
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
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
    rescanTimer.unref?.()
  }
}

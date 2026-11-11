import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { existsSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from 'fs'
import { join, basename } from 'path'
import { expandPath } from './services/path-resolver'
import { installTool } from './services/tool-installer'
import { checkInstallStatus, checkPerVersionStatus } from './services/install-detector'
import { getLinkedToolIds } from './services/install-ledger'
import { appVersionsFor, appDisplayName } from '../shared/app-versions'
import { detectApps } from './services/app-detector'
import { detectGenericHosts } from './hosts/registry'
import { uninstallTool } from './services/tool-uninstaller'
import { checkForUpdate, downloadAndInstallUpdate } from './services/app-updater'
import { formatPreview, previewScripts } from './services/script-preview'
import { loadSettings, saveSettings } from './services/settings-store'
import { detectCloudRoots, suggestedSharedFolder } from './services/cloud-folders'
import { buildSource } from './sources/source-registry'
import { getManifestValidationErrors, clearValidationErrors, findSchemaPath } from './services/catalog-scanner'
import { registerAuthoringHandlers } from './authoring-ipc'
import { ensureWorkspaceAsync } from './services/workspace-files'
import { HubConfig } from '../shared/hub.config'
import type { Catalog, ToolManifest, CategoryInfo, DetectedApps, InstallResult } from '../shared/types'
import type { HubSettings, ToolSource } from '../shared/settings-types'

// ─── Config ───────────────────────────────────────────────────────────────────

const SCAN_TIMEOUT_MS = 30_000
const RESCAN_INTERVAL_MS = 5 * 60 * 1000

// ─── State ────────────────────────────────────────────────────────────────────

let catalog: Catalog | null = null
let detectedApps: DetectedApps | null = null
let detectingApps: Promise<DetectedApps> | null = null

/** Legacy AE/C4D/Houdini detection + every adapter-driven host, honouring Settings overrides. */
async function ensureDetectedApps(): Promise<DetectedApps> {
  if (detectedApps) return detectedApps
  if (!detectingApps) {
    const overrides = loadSettings().hostOverrides ?? {}
    detectingApps = detectGenericHosts(overrides)
      .then((hosts) => {
        detectedApps = { ...detectApps(overrides), hosts }
        return detectedApps
      })
      .finally(() => { detectingApps = null })
  }
  return detectingApps
}
let scanInFlight = false
let lastScanAt = 0

/**
 * Workspace tools are live-linked, so a tool that shows up in the workspace while the hub is running
 * (an AI wrote it straight into the folder, a zip was dropped in, ...) is installed automatically.
 * The first scan for a given workspace is only a baseline, so existing tools are never mass-installed.
 */
let knownWorkspace: { path: string; ids: Set<string> } | null = null
let autoInstallHook: ((toolId: string) => Promise<unknown>) | null = null

let workspaceWatcher: FSWatcher | null = null
let workspaceWatchPath = ''
let workspaceDebounce: NodeJS.Timeout | null = null

/** Rescan shortly after files change in the workspace (an AI agent writing a tool, a zip extracted, ...). */
export function watchWorkspace(): void {
  const path = loadSettings().workspacePath ?? ''
  if (path === workspaceWatchPath && workspaceWatcher) return
  workspaceWatcher?.close()
  workspaceWatcher = null
  workspaceWatchPath = path
  if (!path || !existsSync(path)) return
  try {
    workspaceWatcher = watch(path, { recursive: true }, (_evt, file) => {
      const f = String(file ?? '')
      if (/(^|[\\/])(node_modules|\.git)([\\/]|$)/.test(f)) return
      if (workspaceDebounce) clearTimeout(workspaceDebounce)
      workspaceDebounce = setTimeout(() => triggerBackgroundScan(), 2500)
    })
    workspaceWatcher.on('error', () => {
      workspaceWatcher?.close()
      workspaceWatcher = null
    })
  } catch (err) {
    console.warn('[workspace] Could not watch folder:', err)
  }
}

function newWorkspaceToolIds(tools: ToolManifest[]): string[] {
  const path = loadSettings().workspacePath ?? ''
  const ids = tools.filter((t) => t._sourceType === 'workspace').map((t) => t.id)
  const prev = knownWorkspace
  knownWorkspace = { path, ids: new Set(ids) }
  if (!prev || prev.path !== path) return []
  return ids.filter((id) => !prev.ids.has(id))
}
const FOCUS_RESCAN_MIN_MS = 30_000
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

/**
 * Auto-detect candidate source paths for first-run onboarding.
 * Returns an array of absolute paths that exist on this machine.
 */
export function detectDefaultSources(): ToolSource[] {
  const candidates: ToolSource[] = []

  for (const root of detectCloudRoots()) {
    const shared = suggestedSharedFolder(root)
    if (!existsSync(shared)) continue
    candidates.push({
      id: slugify(shared),
      type: 'folder',
      path: shared,
      label: `${HubConfig.sharedFolderName} (${root.provider})`,
      enabled: true,
      trust: 'untrusted',
    })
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
  const settings = loadSettings()
  const activeConfigs = settings.sources.filter((s) => s.enabled)

  const sources = activeConfigs.map(buildSource).filter(Boolean) as import('./sources/types').ToolSourceService[]

  if (sources.length === 0) {
    console.warn('[catalog] No sources configured or reachable — skipping scan')
    return
  }

  try {
    const t0 = Date.now()
    lastScanAt = t0
    clearValidationErrors()

    const scanPromise = Promise.all(sources.map((s) => s.list())).then((results) => results.flat())
    const timeout = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), SCAN_TIMEOUT_MS)
    )

    const scannedTools = await Promise.race([scanPromise, timeout])
    if (!scannedTools) {
      console.warn(`[catalog] Scan timed out after ${SCAN_TIMEOUT_MS}ms — keeping current catalog`)
      return
    }

    // De-duplicate by tool id (earlier sources win; sources are ordered by user preference)
    const toolMap = new Map<string, ToolManifest>()
    for (const tool of scannedTools) {
      if (!toolMap.has(tool.id)) toolMap.set(tool.id, tool)
    }
    const tools = Array.from(toolMap.values())

    console.log(`[catalog] Scan: ${tools.length} tools from ${sources.length} source(s) in ${Date.now() - t0}ms`)

    const bundled = getBundledBase()

    // Build category map: bundled defaults → per-source hub.json overrides → auto-generated
    const catMap = new Map<string, CategoryInfo>(
      (bundled.categories || []).map((c) => [c.id, c])
    )
    for (const source of sources) {
      if (source.categories) {
        const cats = await source.categories()
        for (const c of cats) catMap.set(c.id, c)
      }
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

    const notifyRenderer = (): void => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('catalog-updated')
      }
    }
    if (notify) notifyRenderer()

    const fresh = newWorkspaceToolIds(tools).filter((id) => !getLinkedToolIds().includes(id))
    if (fresh.length) console.log(`[auto-install] new workspace tools: ${fresh.join(', ')}`)
    if (fresh.length && autoInstallHook) {
      const hook = autoInstallHook
      void Promise.allSettled(fresh.map((id) => hook(id))).then(() => notifyRenderer())
    }
  } catch (err) {
    console.warn('[catalog] Scan failed:', err)
  }
}

// ─── IPC handlers ─────────────────────────────────────────────────────────────

/** Create the workspace folder and (re)write its AI instruction files. Never throws. */
function prepareWorkspace(path: string | undefined): void {
  if (!path) return
  // Fire-and-forget: a cloud-synced folder makes these writes slow, and they must not block the UI.
  ensureWorkspaceAsync(path, { schemaPath: findSchemaPath() }).catch((err) =>
    console.warn('[workspace] Could not prepare workspace:', err)
  )
}

export function registerIpcHandlers(): void {
  prepareWorkspace(loadSettings().workspacePath)
  ipcMain.handle('get-catalog', async () => {
    const t0 = Date.now()
    const c = loadCatalog()
    console.log(`[ipc] get-catalog: ${Date.now() - t0}ms, ${c.tools.length} tools`)
    return c
  })

  ipcMain.handle('get-detected-apps', async () => {
    const t0 = Date.now()
    const apps = await ensureDetectedApps()
    console.log(`[ipc] get-detected-apps: ${Date.now() - t0}ms`)
    return apps
  })

  ipcMain.handle('check-install-status', async (_, toolId: string) => {
    const t0 = Date.now()
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return 'not_installed'
    const apps = await ensureDetectedApps()
    const result = checkInstallStatus(tool, apps, cat)
    console.log(`[ipc] check-install-status(${toolId}): ${Date.now() - t0}ms => ${result}`)
    return result
  })

  ipcMain.handle('get-linked-tools', () => getLinkedToolIds())

  ipcMain.handle('check-per-version-status', async (_, toolId: string) => {
    const t0 = Date.now()
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return {}
    const apps = await ensureDetectedApps()
    const result = checkPerVersionStatus(tool, apps, cat)
    console.log(`[ipc] check-per-version-status(${toolId}): ${Date.now() - t0}ms`)
    return result
  })

  ipcMain.handle('install-tool', async (event, toolId: string, appPath?: string) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return { success: false, error: 'No window found' }
    return performInstall(window, toolId, appPath)
  })

  // The same tool can be requested twice at once (auto-install + an AI's dev_install); share one run.
  const installsInFlight = new Map<string, Promise<InstallResult>>()
  function performInstall(window: BrowserWindow, toolId: string, appPath?: string): Promise<InstallResult> {
    // Keyed per host version: updating Houdini 21 and 22 at once must be two installs, not one.
    const key = `${toolId}|${appPath ?? ''}`
    const running = installsInFlight.get(key)
    if (running) return running
    const p = performInstallNow(window, toolId, appPath).finally(() => installsInFlight.delete(key))
    installsInFlight.set(key, p)
    return p
  }

  autoInstallHook = async (toolId) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    const r = await performInstall(win, toolId)
    console.log(`[auto-install] ${toolId}: ${r.success ? 'ok' : r.error}`)
  }

  async function performInstallNow(window: BrowserWindow, toolId: string, appPath?: string): Promise<InstallResult> {
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return { success: false, error: 'Tool not found' }

    // No version given (auto-install, MCP dev_install): use the newest detected version of the host app.
    if (!appPath && tool.requiresAppVersion) {
      const versions = appVersionsFor(tool, await ensureDetectedApps())
      const newest = [...versions].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0))[0]
      if (newest) appPath = newest.path
      else return { success: false, error: `No ${appDisplayName(tool)} installation was found to install into.` }
    }

    // Resolve files through the source this tool came from (Settings-linked
    // folders, GitHub, or the legacy default). The bundled catalog no longer
    // carries toolsBasePath, so the old lookup can't find anything.
    const configs = loadSettings().sources.filter((s) => s.enabled)
    const candidates = configs.map(buildSource).filter(Boolean) as import('./sources/types').ToolSourceService[]
    const ordered = [
      ...candidates.filter((s) => s.id === tool._sourceId),
      ...candidates.filter((s) => s.id !== tool._sourceId)
    ]
    let resolvedSource: string | null = null
    for (const src of ordered) {
      resolvedSource = await src.fetch(tool)
      if (resolvedSource) break
    }

    // Untrusted sources: show exactly what will run before anything is executed.
    if (tool._sourceTrust === 'untrusted' &&
        (tool.toolType === 'os_tool' || tool.toolType === 'bundle')) {
      const dir = resolvedSource && existsSync(resolvedSource) && statSync(resolvedSource).isDirectory() ? resolvedSource : null
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning',
        buttons: ['Install anyway', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'Untrusted Source',
        message: `"${tool.name}" comes from an untrusted source and will run scripts on your machine.`,
        detail:
          `Source: ${tool._sourceId ?? 'unknown'}\n\n` +
          `${formatPreview(previewScripts(tool, dir))}\n\n` +
          'Only install tools from sources you trust. You can trust a source in Settings.',
      })
      if (response === 1) return { success: false, error: 'Cancelled by user' }
    }

    return installTool(tool, appPath, window, cat, resolvedSource)
  }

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
    // Author name and publish target don't affect what is scanned or detected.
    const strip = (s: HubSettings): string =>
      JSON.stringify({ ...s, authorName: undefined, defaultPublishTarget: undefined })
    const affectsCatalog = strip(loadSettings()) !== strip(settings)
    saveSettings(settings)
    prepareWorkspace(settings.workspacePath)
    watchWorkspace()
    if (affectsCatalog) {
      // Invalidate catalog and detected-apps cache so changes take effect
      catalog = null
      detectedApps = null
    }
    return loadSettings()
  })

  ipcMain.handle('get-default-workspace-path', (): string => join(app.getPath('documents'), HubConfig.workspaceFolderName))

  ipcMain.handle('detect-default-sources', (): ToolSource[] => {
    return detectDefaultSources()
  })

  ipcMain.handle('get-manifest-errors', () => {
    return getManifestValidationErrors()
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

  registerAuthoringHandlers({
    getTools: () => loadCatalog().tools,
    install: async (toolId, appPath) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) return { success: false, error: 'Tools Hub has no open window. Ask the user to open it.' }
      return performInstall(win, toolId, appPath)
    },
    rescan: async () => {
      // Wait out any scan already running so the fresh result isn't clobbered.
      scanInFlight = true
      try {
        await runDriveScan(true)
      } finally {
        scanInFlight = false
      }
    },
  })

  watchWorkspace()

  // Pick up edits made in the workspace while the app was in the background.
  app.on('browser-window-focus', () => {
    if (Date.now() - lastScanAt > FOCUS_RESCAN_MIN_MS) triggerBackgroundScan()
  })

  // ─── Periodic background rescan (every 5 min) ────────────────────────────

  if (!rescanTimer) {
    rescanTimer = setInterval(() => {
      triggerBackgroundScan()
    }, RESCAN_INTERVAL_MS)
    rescanTimer.unref?.()
  }
}

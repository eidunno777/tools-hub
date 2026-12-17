import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from 'electron'
import { existsSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from 'fs'
import { join, basename, dirname } from 'path'
import { expandPath } from './services/path-resolver'
import { installTool } from './services/tool-installer'
import { resolveToolSource } from './services/install-source'
import { checkInstallStatus, checkPerVersionStatus } from './services/install-detector'
import { getLinkedToolIds, removeLedgerEntry } from './services/install-ledger'
import { installLocations } from './services/install-location'
import { revealFigmaManifest } from './services/install-strategies/figma-plugin'
import { appVersionsFor, appDisplayName } from '../shared/app-versions'
import { detectApps } from './services/app-detector'
import { extractAppIcons } from './services/app-icons'
import { detectGenericHosts, hostVersionLabel } from './hosts/registry'
import { deleteHostFile, hostsSnapshot, pathToTemplate, saveHostDef, testHostDef } from './hosts/custom-hosts'
import { suggestHostFolders } from './hosts/host-discovery'
import { addKnownApp } from './hosts/known-apps'
import type { HostsSnapshot, HostSaveResult, HostSuggestion, HostTestResult } from '../shared/host-defs'
import { uninstallTool } from './services/tool-uninstaller'
import { checkForUpdate, downloadAndInstallUpdate } from './services/app-updater'
import { formatPreview, previewScripts } from './services/script-preview'
import { allowScripts, forgetAllowedScripts, isScriptAllowed, scriptContentHash } from './services/script-allowlist'
import { deleteToolEverywhere, uninstallEverywhere, type DeleteDeps, type DeleteTarget } from './services/tool-deleter'
import { getPublishRecord, removePublishRecord, type PublishRecord } from './services/publish-state'
import { readRawManifest } from './services/tool-publisher'
import { canRemoveShared, insideAnyRoot, resolveAuthorName, type AuthorCheck } from './services/shared-author'
import { listSnapshots, revertTool } from './services/tool-snapshots'
import { loadSettings, redactSettings, saveSettings } from './services/settings-store'
import { detectCloudRoots, suggestedSharedFolder } from './services/cloud-folders'
import { buildSource } from './sources/source-registry'
import { getManifestValidationErrors, clearValidationErrors, findSchemaPath } from './services/catalog-scanner'
import { registerAuthoringHandlers } from './authoring-ipc'
import { forgetSeen, markSeen, unseenIds } from './services/workspace-seen'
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

const REDETECT_MIN_INTERVAL_MS = 30_000
let lastRedetectAt = Date.now() // startup detection counts as the first one

/**
 * Re-run host detection (throttled; called when the window regains focus) so a newly installed or
 * removed app version shows up without a manual Refresh. Only notifies windows when something changed.
 */
export async function redetectHostsIfStale(): Promise<void> {
  const now = Date.now()
  if (now - lastRedetectAt < REDETECT_MIN_INTERVAL_MS || detectingApps) return
  lastRedetectAt = now
  const before = detectedApps ? JSON.stringify(detectedApps) : null
  try {
    const overrides = loadSettings().hostOverrides ?? {}
    const hosts = await detectGenericHosts(overrides)
    const fresh: DetectedApps = { ...detectApps(overrides), hosts }
    if (before === null) {
      detectedApps = detectedApps ?? fresh
      return
    }
    if (JSON.stringify(fresh) === before) return
    detectedApps = fresh
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send('hosts-updated')
    }
  } catch (err) {
    console.warn('[hosts] re-detect failed:', err)
  }
}

let hostsSig = ''

/**
 * Reload hosts/*.json into the adapter + kind registries. When the set of hosts changed since the
 * last call, detection is redone and open windows are told (so the New Tool picker etc. update).
 */
function syncHosts(notify = true): HostsSnapshot {
  const snap = hostsSnapshot(loadSettings(), app.getPath('userData'))
  const sig = JSON.stringify([snap.custom.map((h) => h.def), snap.issues])
  if (sig !== hostsSig) {
    const first = hostsSig === ''
    hostsSig = sig
    detectedApps = null
    // AGENTS.md and _examples/ list every kind, so they must learn about the new host.
    if (!first) prepareWorkspace(loadSettings().workspacePath)
    if (notify && !first) {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('hosts-updated')
      }
    }
  }
  return snap
}

let scanInFlight = false
let lastScanAt = 0

/**
 * Workspace tools are live-linked, so a tool that shows up in the workspace while the hub is running
 * (an AI wrote it straight into the folder, a zip was dropped in, ...) is installed automatically.
 * The first scan for a given workspace is only a baseline, so existing tools are never mass-installed.
 * "Already seen" is persisted (workspace-seen.json), so tools added while the hub was closed install on launch.
 */
let autoInstallHook: ((toolId: string) => Promise<boolean>) | null = null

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

const MAX_AUTO_INSTALL_TRIES = 3
const autoInstallTries = new Map<string, number>()

/** Mark workspace tools as handled so the next rescan does not auto-install them (see workspace-seen.ts). */
function markWorkspaceToolsSeen(ids: string[]): void {
  markSeen(app.getPath('userData'), loadSettings().workspacePath ?? '', ids)
}

/** Workspace tools never seen before. The very first scan for a workspace only records a baseline. */
function newWorkspaceToolIds(tools: ToolManifest[]): string[] {
  const ids = tools.filter((t) => t._sourceType === 'workspace').map((t) => t.id)
  return unseenIds(app.getPath('userData'), loadSettings().workspacePath ?? '', ids)
}const FOCUS_RESCAN_MIN_MS = 30_000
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
  const hostSnap = syncHosts()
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
        const host = hostSnap.custom.find((h) => h.def.id === tool.category)?.def
        catMap.set(tool.category, {
          id: tool.category as CategoryInfo['id'],
          name: host?.displayName ?? tool.category.charAt(0).toUpperCase() + tool.category.slice(1),
          icon: host?.icon ?? 'box',
          color: host?.color ?? '#888888'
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

    const unseen = newWorkspaceToolIds(tools)
    const linked = new Set(getLinkedToolIds())
    markWorkspaceToolsSeen(unseen.filter((id) => linked.has(id)))
    const fresh = unseen.filter((id) => !linked.has(id))
    if (fresh.length) console.log(`[auto-install] new workspace tools: ${fresh.join(', ')}`)
    if (fresh.length && autoInstallHook) {
      const hook = autoInstallHook
      // A tool is only marked seen once it installed (or failed MAX tries), so a failed or
      // too-early attempt is retried on the next scan instead of being dropped.
      void Promise.allSettled(
        fresh.map(async (id) => {
          const ok = await hook(id)
          const tries = (autoInstallTries.get(id) ?? 0) + 1
          autoInstallTries.set(id, tries)
          if (ok || tries >= MAX_AUTO_INSTALL_TRIES) markWorkspaceToolsSeen([id])
        })
      ).then(() => notifyRenderer())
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
  syncHosts(false)
  prepareWorkspace(loadSettings().workspacePath)

  // ─── Host apps (hosts/*.json) ────────────────────────────────────────────
  ipcMain.handle('get-hosts', (): HostsSnapshot => syncHosts())

  ipcMain.handle('save-host', (_, def: unknown, dir: string): HostSaveResult => {
    const res = saveHostDef(def, dir, loadSettings(), app.getPath('userData'))
    if (res.ok) syncHosts()
    return res
  })

  ipcMain.handle('delete-host', (_, file: string): HostSaveResult => {
    const res = deleteHostFile(file, loadSettings(), app.getPath('userData'))
    if (res.ok) syncHosts()
    return res
  })

  // `appPath` is the install folder the user just picked in the wizard (not saved yet).
  ipcMain.handle('test-host', async (_, def: unknown, appPath?: string): Promise<{ result?: HostTestResult; errors: string[] }> => {
    const overrides = { ...(loadSettings().hostOverrides ?? {}) }
    const id = (def as { id?: unknown } | null)?.id
    if (appPath && typeof id === 'string') overrides[id] = appPath
    return testHostDef(def, overrides)
  })

  ipcMain.handle('add-known-app', (_, appId: string, dir: string): HostSaveResult => {
    const res = addKnownApp(String(appId), String(dir), loadSettings(), app.getPath('userData'))
    if (res.ok) syncHosts()
    return res
  })

  ipcMain.handle('suggest-host-folders', (_, opts: { name: string; appPath?: string }): HostSuggestion[] => {
    try {
      return suggestHostFolders(String(opts?.name ?? ''), opts?.appPath || undefined)
    } catch {
      return []
    }
  })

  ipcMain.handle(
    'pick-host-folder',
    async (event, opts: { title?: string; defaultPath?: string; appPath?: string }): Promise<{ path: string; template: string } | null> => {
      const win = BrowserWindow.fromWebContents(event.sender)
      const res = await dialog.showOpenDialog(win!, {
        properties: ['openDirectory', 'createDirectory'],
        title: opts?.title ?? 'Choose a folder',
        defaultPath: opts?.defaultPath && existsSync(opts.defaultPath) ? opts.defaultPath : undefined,
      })
      const path = res.canceled ? null : (res.filePaths[0] ?? null)
      return path ? { path, template: pathToTemplate(path, opts?.appPath) } : null
    }
  )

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

  ipcMain.handle('get-app-icons', async () => extractAppIcons(await ensureDetectedApps()))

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
    return performInstall(window, toolId, appPath, true)
  })

  // The same tool can be requested twice at once (auto-install + an AI's dev_install); share one run.
  const installsInFlight = new Map<string, Promise<InstallResult>>()
  /** `userInitiated`: someone clicked Install. Auto-install and MCP installs run unattended and confirm scripts first. */
  function performInstall(window: BrowserWindow, toolId: string, appPath?: string, userInitiated = false): Promise<InstallResult> {
    // Keyed per host version: updating Houdini 21 and 22 at once must be two installs, not one.
    const key = `${toolId}|${appPath ?? ''}`
    const running = installsInFlight.get(key)
    if (running) return running
    const p = performInstallNow(window, toolId, appPath, userInitiated).finally(() => installsInFlight.delete(key))
    installsInFlight.set(key, p)
    return p
  }

  /** Installs that nobody clicked (auto-install, relink) still need to say when a link fell back to a copy. */
  const notifyInstallNote = (win: BrowserWindow, toolName: string, note: string): void => {
    win.webContents.send('install-note', { toolName, note })
  }

  autoInstallHook = async (toolId) => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return false
    const r = await performInstall(win, toolId)
    console.log(`[auto-install] ${toolId}: ${r.success ? 'ok' : r.error}`)
    if (r.success && r.note) notifyInstallNote(win, loadCatalog().tools.find((t) => t.id === toolId)?.name ?? toolId, r.note)
    return r.success
  }

  /** Reinstall a tool everywhere it is currently installed, so a workspace tool replaces its old copy with a live link. */
  const relinkIfInstalled = async (toolId: string): Promise<void> => {
    const win = BrowserWindow.getAllWindows()[0]
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!win || !tool) return
    const targets = installedTargets(tool, await ensureDetectedApps(), cat).map((t) => t.appPath)
    for (const appPath of targets) {
      const r = await performInstall(win, toolId, appPath)
      if (r.success && r.note) notifyInstallNote(win, tool.name, r.note)
    }
  }

  /** Every host location a tool is currently installed in (one per app version for versioned hosts). */
  function installedTargets(tool: ToolManifest, apps: DetectedApps, cat: Catalog): DeleteTarget[] {
    const installed = (s?: string): boolean => s === 'installed' || s === 'update_available'
    if (tool.requiresAppVersion) {
      return Object.entries(checkPerVersionStatus(tool, apps, cat))
        .filter(([, s]) => installed(s))
        .map(([appPath]) => ({ appPath, label: hostVersionLabel(appPath) || basename(appPath) }))
    }
    return installed(checkInstallStatus(tool, apps, cat)) ? [{ label: tool.name }] : []
  }

  const ownDeleteDeps = (): DeleteDeps => ({
    uninstall: uninstallTool,
    trash: (p) => shell.trashItem(p),
    cleanup: (toolId) => {
      const userData = app.getPath('userData')
      removeLedgerEntry(toolId)
      removePublishRecord(userData, toolId)
      forgetAllowedScripts(userData, toolId)
      forgetSeen(userData, toolId)
    },
  })

  const finishToolChange = async (win: BrowserWindow | null, message: string, toolName: string): Promise<void> => {
    catalog = null
    await runDriveScan(true)
    if (win && !win.isDestroyed()) notifyInstallNote(win, toolName, message)
  }

  /**
   * Remove a tool from every host it is installed in. With `deleteFolder` (workspace tools only) the
   * workspace folder then goes to the Trash. `byAi` words the confirmation for an MCP request.
   */
  async function removeToolFlow(
    toolId: string,
    opts: { deleteFolder: boolean; byAi?: boolean; win?: BrowserWindow | null }
  ): Promise<{ ok: boolean; message: string; uninstalledFrom: string[]; cancelled?: boolean }> {
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return { ok: false, message: `No tool with id "${toolId}".`, uninstalledFrom: [] }
    const isWorkspace = tool._sourceType === 'workspace' && !!tool._toolDir
    if (opts.deleteFolder && !isWorkspace) {
      return { ok: false, message: 'Only workspace tools can be deleted. Shared-folder and GitHub tools can be uninstalled.', uninstalledFrom: [] }
    }

    const apps = await ensureDetectedApps()
    const targets = installedTargets(tool, apps, cat)
    const where = installLocations(tool, apps)
    const publish = opts.deleteFolder ? getPublishRecord(app.getPath('userData'), toolId) : undefined
    const published = publish && existsSync(publish.targetPath) ? publish : undefined
    // Removing the shared copy is a separate, author-only choice, and never something an AI can trigger.
    const sharedCheck = published && !opts.byAi ? checkSharedRemoval(published.targetPath, published) : undefined
    const offerShared = !!sharedCheck?.ok
    const trashName = process.platform === 'win32' ? 'Recycle Bin' : 'Trash'
    const lines = [
      targets.length ? `Uninstalls from:\n${(where.length ? where.map((l) => `  ${l.path}`) : targets.map((t) => `  ${t.label}`)).join('\n')}` : 'It is not installed in any app.',
      ...(opts.deleteFolder ? [`\nMoves this folder to the ${trashName}:\n  ${tool._toolDir}`] : []),
      ...(published
        ? [
            offerShared
              ? `\nA published copy exists at ${published.targetPath}. "Delete" leaves it for teammates (it will keep showing in Tools Hub). "Delete + remove shared copy" also moves it to the ${trashName} for everyone.`
              : `\nA published copy exists at ${published.targetPath}. It is left alone, so teammates keep it.${sharedCheck && !sharedCheck.ok && sharedCheck.reason ? ' ' + sharedCheck.reason : ''}`,
          ]
        : []),
    ]
    const win = opts.win ?? BrowserWindow.getAllWindows()[0] ?? null
    win?.show()
    const verb = opts.deleteFolder ? 'Delete' : 'Uninstall'
    const buttons = offerShared ? [verb, `${verb} + remove shared copy`, 'Cancel'] : [verb, 'Cancel']
    const box: Electron.MessageBoxOptions = {
      type: 'warning',
      buttons,
      defaultId: buttons.length - 1,
      cancelId: buttons.length - 1,
      title: opts.byAi ? `${verb} requested by an AI assistant` : `${verb} tool`,
      message: `${opts.byAi ? 'An AI assistant wants to ' + verb.toLowerCase() : verb} "${tool.name}"${opts.byAi ? '' : '?'}`,
      detail: lines.join('\n'),
    }
    const { response } = win ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box)
    if (response >= buttons.length - 1) return { ok: false, message: `The user declined to ${verb.toLowerCase()} the tool.`, uninstalledFrom: [], cancelled: true }
    const alsoRemoveShared = offerShared && response === 1

    const deps = ownDeleteDeps()
    if (!opts.deleteFolder) {
      const r = await uninstallEverywhere(tool, targets, deps)
      if (r.ok) removeLedgerEntry(toolId)
      const message = r.ok ? `Uninstalled "${tool.name}".` : `Could not uninstall from: ${r.failures.map((f) => `${f.label} (${f.error})`).join('; ')}`
      await finishToolChange(win, message, tool.name)
      return { ok: r.ok, message, uninstalledFrom: r.uninstalled }
    }
    const out = await deleteToolEverywhere(tool, tool._toolDir ?? null, targets, deps)
    let message = out.ok ? `Deleted "${tool.name}". The folder is in the ${trashName}.` : (out.error ?? 'Delete failed.')
    if (out.ok && alsoRemoveShared && published) {
      try {
        await shell.trashItem(published.targetPath)
        message = `Deleted "${tool.name}" and removed the shared copy. Both are in the ${trashName}.`
      } catch (err) {
        message = `Deleted "${tool.name}", but the shared copy could not be removed: ${(err as Error).message}`
      }
    }
    await finishToolChange(win, message, tool.name)
    if (!out.ok && out.uninstalled.length > 0 && !out.folderTrashed && tool._toolDir) {
      const failBox: Electron.MessageBoxOptions = {
        type: 'error',
        buttons: ['Show folder', 'Close'],
        defaultId: 0,
        cancelId: 1,
        title: 'Folder not deleted',
        message: `"${tool.name}" was uninstalled, but its folder is still in My Tools.`,
        detail: `${out.error ?? ''}\n\n${tool._toolDir}\n\nClose any app that has these files open (After Effects keeps CEP panels locked while running), then delete it again.`,
      }
      const r = win ? await dialog.showMessageBox(win, failBox) : await dialog.showMessageBox(failBox)
      if (r.response === 0) void shell.openPath(dirname(tool._toolDir))
    }
    return { ok: out.ok, message, uninstalledFrom: out.uninstalled }
  }

  /** Author gate + location safety for removing a published copy. */
  function checkSharedRemoval(dir: string, record?: PublishRecord): AuthorCheck {
    const s = loadSettings()
    const roots = s.sources.filter((x) => x.type === 'folder' && x.path).map((x) => x.path as string)
    if (!insideAnyRoot(dir, roots)) return { ok: false, reason: 'That copy is not inside one of your team libraries.' }
    const manifest = readRawManifest(dir)
    if (!manifest) return { ok: false, reason: 'The shared copy has no readable manifest.' }
    return canRemoveShared(manifest as { publishedBy?: string; author?: string }, resolveAuthorName(s.authorName), record, dir)
  }

  /** Remove a tool that lives only in a team library: uninstall it here, then move its folder to the Trash. */
  async function removeSharedFlow(
    toolId: string,
    win?: BrowserWindow | null
  ): Promise<{ ok: boolean; message: string; cancelled?: boolean }> {
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool || tool._sourceType !== 'folder' || !tool._toolDir) {
      return { ok: false, message: 'That tool is not in a team library.' }
    }
    const check = checkSharedRemoval(tool._toolDir, getPublishRecord(app.getPath('userData'), toolId))
    if (!check.ok) return { ok: false, message: check.reason ?? 'You cannot remove this tool.' }

    const trashName = process.platform === 'win32' ? 'Recycle Bin' : 'Trash'
    const targets = installedTargets(tool, await ensureDetectedApps(), cat)
    const owner = win ?? BrowserWindow.getAllWindows()[0] ?? null
    owner?.show()
    const box: Electron.MessageBoxOptions = {
      type: 'warning',
      buttons: ['Remove from team library', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Remove shared tool',
      message: `Remove "${tool.name}" from the team library?`,
      detail: [
        `Moves this folder to the ${trashName}:\n  ${tool._toolDir}`,
        '\nEveryone using this team library loses the tool once it syncs, and it is uninstalled from this computer.',
      ].join('\n'),
    }
    const { response } = owner ? await dialog.showMessageBox(owner, box) : await dialog.showMessageBox(box)
    if (response !== 0) return { ok: false, message: 'Cancelled.', cancelled: true }

    const out = await deleteToolEverywhere(tool, tool._toolDir, targets, ownDeleteDeps())
    const message = out.ok ? `Removed "${tool.name}" from the team library. It is in the ${trashName}.` : (out.error ?? 'Remove failed.')
    await finishToolChange(owner, message, tool.name)
    return { ok: out.ok, message }
  }

  async function performInstallNow(window: BrowserWindow, toolId: string, appPath?: string, userInitiated = false): Promise<InstallResult> {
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
    const resolved = await resolveToolSource(tool, candidates)
    if (!resolved.ok) return { success: false, error: resolved.error }
    const resolvedSource = resolved.path

    // Anything that runs scripts needs a yes: always for untrusted sources, and for unattended installs
    // (auto-install, an AI's dev_install) even from the workspace, unless approved for this exact content.
    if (tool.toolType === 'os_tool' || tool.toolType === 'bundle') {
      const untrusted = tool._sourceTrust === 'untrusted'
      const dir = resolvedSource && existsSync(resolvedSource) && statSync(resolvedSource).isDirectory() ? resolvedSource : null
      const userData = app.getPath('userData')
      const hash = scriptContentHash(tool, dir)
      if ((untrusted || !userInitiated) && !isScriptAllowed(userData, tool.id, hash)) {
        window.show()
        const why = untrusted
          ? `comes from an untrusted source (${tool._sourceId ?? 'unknown'})`
          : 'is being installed without a click (a new workspace tool, or an AI assistant)'
        const { response, checkboxChecked } = await dialog.showMessageBox(window, {
          type: 'warning',
          buttons: ['Install', 'Cancel'],
          defaultId: 1,
          cancelId: 1,
          title: 'Run installer scripts?',
          message: `"${tool.name}" ${why} and will run scripts on your machine.`,
          detail: `${formatPreview(previewScripts(tool, dir))}\n\nOnly install tools you trust.`,
          checkboxLabel: 'Always allow this tool (until its scripts change)',
        })
        if (response === 1) return { success: false, error: 'Cancelled by user' }
        if (checkboxChecked) allowScripts(userData, tool.id, hash)
      }
    }

    return installTool(tool, appPath, window, cat, resolvedSource)
  }

  ipcMain.handle('uninstall-tool', async (_, toolId: string, appPath?: string) => {
    const cat = loadCatalog()
    const tool = cat.tools.find((t) => t.id === toolId)
    if (!tool) return { success: false, error: 'Tool not found' }
    return uninstallTool(tool, appPath)
  })

  ipcMain.handle('open-figma-manifest', (_, toolId: string) => {
    const tool = loadCatalog().tools.find((t) => t.id === toolId)
    const loc = tool && installLocations(tool)[0]
    const manifest = loc && join(loc.path, 'manifest.json')
    if (!manifest || !existsSync(manifest)) return { ok: false, error: 'Download the plugin first.' }
    revealFigmaManifest(manifest)
    return { ok: true }
  })

  ipcMain.handle('show-tool-context-menu', async (event, toolId: string) => {
    const tool = loadCatalog().tools.find((t) => t.id === toolId)
    if (!tool) return
    const reveal = (p: string): void => {
      if (statSync(p).isDirectory()) void shell.openPath(p)
      else shell.showItemInFolder(p)
    }
    const locations = installLocations(tool, await ensureDetectedApps())
    const items: Electron.MenuItemConstructorOptions[] = []
    if (tool._toolDir && (tool._sourceType === 'workspace' || tool._sourceType === 'folder')) {
      items.push({ label: 'Edit with AI...', click: () => event.sender.send('edit-tool', toolId) }, { type: 'separator' })
    }
    items.push(
      ...(locations.length === 0
        ? [{ label: 'Open Install Location', enabled: false }]
        : locations.map((l) => ({
            label: locations.length > 1 && l.label ? `Open Install Location (${l.label})` : 'Open Install Location',
            click: () => reveal(l.path),
          }))
      )
    )
    const figmaManifest = tool.toolType === 'figma_plugin' && locations[0] ? join(locations[0].path, 'manifest.json') : ''
    if (figmaManifest && existsSync(figmaManifest)) {
      items.push({ label: 'Copy Manifest Path', click: () => clipboard.writeText(figmaManifest) })
    }
    if (tool._toolDir) {
      const dir = tool._toolDir
      items.push({ type: 'separator' }, { label: 'Open Tool Source Folder', click: () => void shell.openPath(dir) })
    }
    if (tool._sourceType === 'workspace' && tool._toolDir) {
      const dir = tool._toolDir
      const userData = app.getPath('userData')
      const snapshots = listSnapshots(toolId, userData)
      items.push(
        { type: 'separator' },
        {
          label: 'Revert to Previous Version',
          enabled: snapshots.length > 0,
          click: () => {
            const win = BrowserWindow.fromWebContents(event.sender)
            const res = revertTool(toolId, dir, userData)
            if (win) notifyInstallNote(win, tool.name, res.ok ? 'Reverted to the previous version.' : (res.error ?? 'Could not revert.'))
            if (res.ok) void relinkIfInstalled(toolId).then(() => runDriveScan(true))
          },
        },
        {
          label: 'Delete Tool...',
          click: () => void removeToolFlow(toolId, { deleteFolder: true, win: BrowserWindow.fromWebContents(event.sender) }),
        }
      )
    }
    if (tool._sourceType === 'folder' && tool._toolDir) {
      const check = checkSharedRemoval(tool._toolDir, getPublishRecord(app.getPath('userData'), toolId))
      const win = BrowserWindow.fromWebContents(event.sender)
      items.push(
        { type: 'separator' },
        {
          label: 'Remove from Team Library...',
          click: () => {
            // Clickable even for non-authors so they see why it is refused.
            if (check.ok) void removeSharedFlow(toolId, win)
            else void dialog.showMessageBox(win ?? BrowserWindow.getAllWindows()[0], { type: 'info', message: 'Only the author can remove this tool', detail: check.reason })
          },
        }
      )
    }
    Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(event.sender) ?? undefined })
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
    syncHosts()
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
    return redactSettings(loadSettings())
  })

  ipcMain.handle('set-settings', (_, settings: HubSettings): HubSettings => {
    // Author name, publish target and first-run state don't affect what is scanned or detected.
    const strip = (s: HubSettings): string =>
      JSON.stringify({
        ...s,
        authorName: undefined,
        defaultPublishTarget: undefined,
        intent: undefined,
        checklistDismissed: undefined,
        importedOnce: undefined,
      })
    const affectsCatalog = strip(redactSettings(loadSettings())) !== strip(settings)
    saveSettings(settings)
    syncHosts()
    prepareWorkspace(settings.workspacePath)
    watchWorkspace()
    if (affectsCatalog) {
      // Invalidate catalog and detected-apps cache so changes take effect
      catalog = null
      detectedApps = null
    }
    return redactSettings(loadSettings())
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
    getInstallContext: async () => ({ apps: await ensureDetectedApps(), catalog: loadCatalog() }),
    install: async (toolId, appPath) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) return { success: false, error: 'Tools Hub has no open window. Ask the user to open it.' }
      return performInstall(win, toolId, appPath)
    },
    relinkIfInstalled,
    markSeen: markWorkspaceToolsSeen,
    removeTool: (toolId, deleteFolder) => removeToolFlow(toolId, { deleteFolder, byAi: true }),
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

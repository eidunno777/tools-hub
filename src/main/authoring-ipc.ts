import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { homedir, userInfo } from 'os'
import {
  buildServerEntry,
  connectMcp,
  disconnectMcp,
  configSnippet,
  getMcpStatus,
  healMcp,
  refreshSkills,
  type McpLaunch,
  type McpPaths,
} from './services/mcp-config'
import { verifyMcpServer } from './services/mcp-verify'
import { cancelHostResearch, listResearchAgents, startHostResearch } from './services/host-research'
import { hostsSnapshot } from './hosts/custom-hosts'
import type { HostResearchEvent, ResearchAgentInfo } from '../shared/host-defs'
import { isClaudeDesktopRunning, launchClaudeDesktop, quitClaudeDesktop } from './services/claude-desktop-control'
import { unwatchFile, watchFile } from 'fs'
import { RESCAN_SIGNAL_FILE, startBridge } from './services/mcp-bridge'
import { basename, isAbsolute, join, relative } from 'path'
import { existsSync, rmSync } from 'fs'
import { loadSettings } from './services/settings-store'
import { getLinkedToolIds } from './services/install-ledger'
import { readEditFiles } from './services/tool-update'
import { EDIT_INLINE_CAP } from '../shared/ai-spec'
import { kindForManifest } from '../shared/tool-kinds'
import {
  analyzeImports,
  replaceToolFiles,
  importPath,
  generateInPlace,
  scanForUnmanaged,
  addToHubIgnore,
  repairManifestFile,
} from './services/tool-importer'
import type {
  McpClientId,
  McpConnectResult,
  UnmanagedItem,
  ImportRequest,
  ImportResponse,
  GenerateRequest,
  GenerateAllResponse,
  RepairResponse,
  UpdateToolRequest,
  UpdateToolResponse,
  EditContextResponse,
} from '../shared/authoring-types'
import {
  existingToolIds,
  findToolDirById,
  readRawManifest,
  createTool,
  publishTool,
  pullTool,
  validateToolDir,
  diffToolDirs,
  type AuthoringContext,
  type CreateToolSpec,
} from './services/tool-publisher'
import type { Catalog, DetectedApps, ToolManifest } from '../shared/types'
import { getToolInstallStatus } from './services/install-status'
import { snapshotTool } from './services/tool-snapshots'
import type { BumpKind } from '../shared/semver'
import { getPublishRecord } from './services/publish-state'

interface Deps {
  getTools: () => ToolManifest[]
  /** Detected host apps and the catalog, for install-status queries from the MCP server. */
  getInstallContext: () => Promise<{ apps: DetectedApps; catalog: Catalog }>

  /** Rescan sources and notify the renderer. */
  rescan: () => Promise<void>
  /** Install (or dev-install) a tool as if the user pressed Install. */
  install: (toolId: string, appPath?: string) => Promise<{ success: boolean; error?: string }>
  /** Reinstall wherever the tool is already installed (swaps a copy for a live link). */
  relinkIfInstalled: (toolId: string) => Promise<void>
  /** Uninstall everywhere (and, for workspace tools, trash the folder) after the user confirms in the app. */
  removeTool: (toolId: string, deleteFolder: boolean) => Promise<{ ok: boolean; message: string; uninstalledFrom: string[]; cancelled?: boolean }>
}

function context(): AuthoringContext {
  const s = loadSettings()
  let fallback = 'Unknown'
  try {
    fallback = userInfo().username
  } catch {
    /* ignore */
  }
  return { stateDir: app.getPath('userData'), authorName: s.authorName?.trim() || fallback }
}

function within(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
}

function fail(code: string, error: string): { ok: false; code: string; error: string } {
  return { ok: false, code, error }
}

function workspaceTool(deps: Deps, toolId: string): ToolManifest | null {
  const t = deps.getTools().find((x) => x.id === toolId)
  return t && t._sourceType === 'workspace' && t._toolDir ? t : null
}

function uniqueFolder(parent: string, name: string): string {
  let candidate = join(parent, name)
  for (let i = 2; existsSync(candidate) && i < 1000; i++) candidate = join(parent, `${name} (${i})`)
  return candidate
}

/** Everything the "Edit with AI" sheet needs about the tool in `toolDir`, read from disk. */
function editContext(toolDir: string, sourceType: 'workspace' | 'folder', sourceLabel: string): EditContextResponse {
  const raw = readRawManifest(toolDir)
  if (!raw || typeof raw.id !== 'string') return fail('no_manifest', 'This tool has no readable manifest.')
  const kind = kindForManifest(raw as unknown as ToolManifest)
  return {
    ok: true,
    toolId: raw.id,
    name: String(raw.name ?? raw.id),
    version: String(raw.version ?? '1.0.0'),
    hostLabel: kind?.hostLabel ?? 'Tools Hub',
    // "Script (.jsx) - File > Scripts" -> "Script"
    kindLabel: kind?.label.replace(/\s*[(-].*$/, '').trim() || undefined,
    sourceType,
    sourceLabel,
    toolDir,
    files: readEditFiles(toolDir, EDIT_INLINE_CAP),
    liveLinked: getLinkedToolIds().includes(raw.id),
    needsCopy: sourceType === 'folder',
  }
}

function publishTargetDir(): { id: string; dir: string } | null {
  const s = loadSettings()
  const folders = s.sources.filter((x) => x.type === 'folder' && x.enabled && x.path)
  const chosen = folders.find((x) => x.id === s.defaultPublishTarget) ?? folders[0]
  return chosen?.path ? { id: chosen.id, dir: chosen.path } : null
}

/**
 * Local bridge for the MCP server (dev install + confirmed publish) and a
 * signal file it touches after writing tools, so the hub rescans immediately.
 */
function startMcpIntegration(
  deps: Deps,
  runPublish: (toolId: string, bump: BumpKind, force: boolean) => Promise<object>
): void {
  const userData = app.getPath('userData')
  const bridge = startBridge(userData, {
    // Read-only: one tool when toolId is given, otherwise every tool the hub knows.
    get_install_status: async (p) => {
      const { apps, catalog } = await deps.getInstallContext()
      const wanted = typeof p.toolId === 'string' && p.toolId ? p.toolId : ''
      const tools = deps.getTools().filter((t) => !wanted || t.id === wanted)
      if (wanted && tools.length === 0) throw new Error(`Tools Hub does not know a tool with id "${wanted}". Ask the user to refresh it, or call list_tools.`)
      const seen = new Set<string>()
      return tools
        .filter((t) => !seen.has(t.id) && !!seen.add(t.id))
        .map((t) => getToolInstallStatus(t, apps, catalog))
    },
    publish_tool: async (p) => {
      const toolId = String(p.toolId ?? '')
      const bump = (['patch', 'minor', 'major', 'none'].includes(String(p.bump)) ? p.bump : 'patch') as BumpKind
      const t = workspaceTool(deps, toolId)
      if (!t) throw new Error(`No workspace tool with id "${toolId}". Only workspace tools can be published.`)
      const target = publishTargetDir()
      if (!target) throw new Error('No shared folder is configured, so there is nothing to publish to. Publishing is only needed for sharing tools with other people; the tool is already usable from the workspace.')

      const win = BrowserWindow.getAllWindows()[0]
      win?.show()
      const opts: Electron.MessageBoxOptions = {
        type: 'question',
        buttons: ['Publish', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'Publish requested by an AI assistant',
        message: `An AI assistant wants to publish "${t.name}" (${bump === 'none' ? 'no version change' : `${bump} version bump`}).`,
        detail: `Destination: ${target.dir}`,
      }
      const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
      if (response !== 0) throw new Error('The user declined to publish.')

      const res = (await runPublish(toolId, bump, false)) as { ok: boolean } & Record<string, unknown>
      if (!res.ok) throw new Error(String(res.error ?? 'Publish failed.'))
      return { published: true, version: res.version, previousVersion: res.previousVersion, targetPath: res.targetPath }
    },
    uninstall_tool: async (p) => {
      const res = await deps.removeTool(String(p.toolId ?? ''), false)
      if (!res.ok) throw new Error(res.message)
      return { uninstalled: true, from: res.uninstalledFrom, message: res.message }
    },
    delete_tool: async (p) => {
      const res = await deps.removeTool(String(p.toolId ?? ''), true)
      if (!res.ok) throw new Error(res.message)
      return { deleted: true, from: res.uninstalledFrom, message: res.message }
    },
    confirm_create_host: async (p) => {
      const win = BrowserWindow.getAllWindows()[0]
      win?.show()
      const host = (p.host ?? {}) as { id?: unknown; displayName?: unknown; targets?: Record<string, { path?: unknown }> }
      const targets = Object.entries(host.targets ?? {}).map(([name, t]) => `  ${name}: ${JSON.stringify(t?.path)}`)
      const opts: Electron.MessageBoxOptions = {
        type: 'question',
        buttons: ['Add app', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        title: 'Add app requested by an AI assistant',
        message: `An AI assistant wants to add "${String(host.displayName ?? host.id ?? 'a new app')}" to Tools Hub.`,
        detail: `Tools for this app will be written to:\n${targets.join('\n') || '  (no targets)'}\n\nOnly continue if these folders look right.`,
      }
      const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
      if (response !== 0) throw new Error('The user declined to add this app.')
      return { confirmed: true }
    },
    dev_install: async (p) => {
      const toolId = String(p.toolId ?? '')
      if (!deps.getTools().some((x) => x.id === toolId)) {
        throw new Error(`No tool with id "${toolId}". Call list_tools, or ask the user to refresh Tools Hub.`)
      }
      const res = await deps.install(toolId, typeof p.appPath === 'string' ? p.appPath : undefined)
      if (!res.success) throw new Error(res.error ?? 'Install failed.')
      return { installed: true }
    },
  })

  const signal = join(userData, RESCAN_SIGNAL_FILE)
  watchFile(signal, { interval: 1500 }, (cur, prev) => {
    if (cur.mtimeMs !== prev.mtimeMs) void deps.rescan()
  })

  app.on('will-quit', () => {
    bridge.close()
    unwatchFile(signal)
  })
}

function mcpPaths(): McpPaths {
  return { home: homedir(), platform: process.platform, appData: process.env.APPDATA, localAppData: process.env.LOCALAPPDATA }
}

/** Clients whose config we changed this session; they need a restart to load the server. */
const restartPending = new Set<McpClientId>()

function mcpLaunch(): McpLaunch {
  return {
    execPath: process.execPath,
    serverScript: join(__dirname, 'mcp-server.js'),
    userDataDir: app.getPath('userData'),
  }
}

function registerMcpHandlers(): void {
  ipcMain.handle('get-mcp-status', () => getMcpStatus(mcpPaths(), mcpLaunch(), restartPending))
  ipcMain.handle('connect-mcp', async (_e, ids: McpClientId[]): Promise<McpConnectResult[]> => {
    const cancelled: McpConnectResult[] = []
    let reopenClaude = false

    // Claude Desktop rewrites its config while running and would drop our entry, so close it first.
    if (ids.includes('claude-desktop') && isClaudeDesktopRunning()) {
      const win = BrowserWindow.getAllWindows()[0]
      const opts: Electron.MessageBoxOptions = {
        type: 'question',
        buttons: ['Close Claude and connect', 'Cancel'],
        defaultId: 0,
        cancelId: 1,
        title: 'Connect Claude Desktop',
        message: 'Claude needs to restart to load Tools Hub.',
        detail: 'Tools Hub will close Claude, add itself, and reopen Claude. Save anything in progress first.',
      }
      const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
      if (response === 0) {
        quitClaudeDesktop()
        reopenClaude = true
      } else {
        cancelled.push({ id: 'claude-desktop', label: 'Claude Desktop', ok: false, error: 'Cancelled. Close Claude, then connect again.' })
        ids = ids.filter((id) => id !== 'claude-desktop')
      }
    }

    const results = connectMcp(ids, mcpPaths(), mcpLaunch())
    const claudeReopened = reopenClaude && launchClaudeDesktop(process.env.LOCALAPPDATA ?? '')
    for (const r of results) {
      if (!r.ok) continue
      if (r.id === 'claude-desktop' && claudeReopened) continue
      restartPending.add(r.id)
    }
    return [...results, ...cancelled]
  })
  ipcMain.handle('disconnect-mcp', (_e, ids: McpClientId[]) => {
    for (const id of ids) restartPending.delete(id)
    return disconnectMcp(ids, mcpPaths())
  })
  ipcMain.handle('dismiss-mcp-restart', (_e, id: McpClientId) => void restartPending.delete(id))
  ipcMain.handle('verify-mcp', () => verifyMcpServer(buildServerEntry(mcpLaunch())))
  ipcMain.handle('get-mcp-snippet', () => configSnippet(mcpLaunch()))

  const connectedClients = (): Set<string> =>
    new Set(getMcpStatus(mcpPaths(), mcpLaunch(), restartPending).filter((c) => c.connected).map((c) => c.id))
  ipcMain.handle('list-research-agents', () => listResearchAgents(connectedClients()))
  ipcMain.handle('start-host-research', (e, appName: string, agentId: ResearchAgentInfo['id']) => {
    const settings = loadSettings()
    const userData = app.getPath('userData')
    const sender = e.sender
    return startHostResearch({
      agentId,
      appName: String(appName).trim(),
      cwd: settings.workspacePath || userData,
      workspacePath: settings.workspacePath,
      mcpConfig: configSnippet(mcpLaunch()),
      hostSnapshot: () => new Map(hostsSnapshot(loadSettings(), userData).custom.map((h) => [h.def.id, JSON.stringify(h.def)])),
      emit: (ev: HostResearchEvent) => {
        if (!sender.isDestroyed()) sender.send('host-research-event', ev)
      },
    })
  })
  ipcMain.handle('cancel-host-research', () => cancelHostResearch())

  // Installed builds only: a dev build must not repoint users' AI apps at the dev binary.
  if (app.isPackaged) {
    try {
      for (const id of healMcp(mcpPaths(), mcpLaunch())) restartPending.add(id)
      refreshSkills(mcpPaths(), mcpLaunch())
    } catch {
      /* best effort */
    }
  }
}

export function registerAuthoringHandlers(deps: Deps): void {
  registerMcpHandlers()
  /** Workspace tools are live-linked, so new ones go straight into the host app. Best effort. */
  const autoInstall = async (toolId: string): Promise<{ installed: boolean; installNote?: string }> => {
    try {
      const r = await deps.install(toolId)
      return r.success ? { installed: true } : { installed: false, installNote: r.error }
    } catch (err) {
      return { installed: false, installNote: (err as Error).message }
    }
  }

  ipcMain.handle('create-tool', async (_e, spec: CreateToolSpec) => {
    const s = loadSettings()
    if (!s.workspacePath) return fail('no_workspace', 'Choose a workspace folder in Settings first.')
    const res = createTool(context(), s.workspacePath, spec)
    if (!res.ok) return res
    await deps.rescan()
    return res.binary ? res : { ...res, ...(await autoInstall(res.manifest.id)) }
  })

  ipcMain.handle('validate-tool', (_e, toolId: string) => {
    const t = workspaceTool(deps, toolId)
    if (!t?._toolDir) return fail('not_found', 'Tool not found in the workspace.')
    return { ok: true, ...validateToolDir(t._toolDir) }
  })

  const runPublish = async (toolId: string, bump: BumpKind, force: boolean) => {
    const t = workspaceTool(deps, toolId)
    if (!t?._toolDir) return fail('not_found', 'Only tools in your workspace can be published.')
    const target = publishTargetDir()
    if (!target) return fail('no_target', 'Publishing needs a shared folder. Add one in Settings under Tool Sources, or skip publishing if you only use these tools yourself.')
    const res = publishTool(context(), {
      toolDir: t._toolDir,
      targetDir: target.dir,
      targetSourceId: target.id,
      bump,
      force,
    })
    if (res.ok) await deps.rescan()
    return res
  }

  ipcMain.handle('publish-tool', (_e, toolId: string, bump: BumpKind, force = false) => runPublish(toolId, bump, force))

  startMcpIntegration(deps, runPublish)

  ipcMain.handle('pull-tool', async (_e, toolId: string) => {
    const t = workspaceTool(deps, toolId)
    if (!t?._toolDir) return fail('not_found', 'Tool not found in the workspace.')
    const target = publishTargetDir()
    if (!target) return fail('no_target', 'No shared folder is configured.')
    const rec = getPublishRecord(app.getPath('userData'), toolId)
    const folder = rec?.targetPath ?? join(target.dir, t._toolDir.split(/[\\/]/).pop() ?? '')
    const res = pullTool(context(), t._toolDir, folder, target.id)
    if (res.ok) await deps.rescan()
    return res
  })

  ipcMain.handle('get-tool-diff', (_e, toolId: string) => {
    const t = workspaceTool(deps, toolId)
    if (!t?._toolDir) return fail('not_found', 'Tool not found in the workspace.')
    const rec = getPublishRecord(app.getPath('userData'), toolId)
    if (!rec) return { ok: true, published: false, added: [], removed: [], modified: [] }
    return { ok: true, published: true, ...diffToolDirs(t._toolDir, rec.targetPath) }
  })

  // ─── Edit with AI ────────────────────────────────────────────────────────

  ipcMain.handle('get-edit-context', (_e, toolId: string): EditContextResponse => {
    const t = deps.getTools().find((x) => x.id === toolId)
    if (!t?._toolDir || (t._sourceType !== 'workspace' && t._sourceType !== 'folder')) {
      return fail('not_editable', 'Only tools in your workspace or a shared folder can be edited.')
    }
    return editContext(t._toolDir, t._sourceType, t._sourceType === 'workspace' ? 'My workspace' : t._sourceLabel ?? 'Shared folder')
  })

  /** Shared-folder tool: copy it into the workspace (recorded as published, so Publish appears once it changes). */
  ipcMain.handle('make-editable-copy', async (_e, toolId: string): Promise<EditContextResponse> => {
    const s = loadSettings()
    if (!s.workspacePath) return fail('no_workspace', 'Choose a workspace folder in Settings first.')
    const t = deps.getTools().find((x) => x.id === toolId)
    if (!t?._toolDir) return fail('not_found', 'Tool not found.')
    let dir = findToolDirById(s.workspacePath, toolId)
    if (!dir) {
      if (t._sourceType !== 'folder') return fail('not_editable', 'Only shared-folder tools need an editable copy.')
      const dest = uniqueFolder(s.workspacePath, basename(t._toolDir))
      const res = pullTool(context(), dest, t._toolDir, t._sourceId ?? '')
      if (!res.ok) {
        rmSync(dest, { recursive: true, force: true })
        return res
      }
      dir = dest
      await deps.rescan()
      // The host still holds the shared-folder copy; relink it so edits show up live.
      await deps.relinkIfInstalled(toolId).catch(() => undefined)
    }
    return editContext(dir, 'workspace', 'My workspace')
  })

  ipcMain.handle('update-tool-files', async (_e, req: UpdateToolRequest): Promise<UpdateToolResponse> => {
    const t = workspaceTool(deps, req.toolId)
    if (!t?._toolDir) return fail('not_found', 'Only tools in your workspace can be updated.')
    try {
      snapshotTool(t.id, t._toolDir, app.getPath('userData'))
    } catch {
      /* an undo point is best-effort */
    }
    const res = replaceToolFiles({ path: req.path, toolDir: t._toolDir })
    if (res.ok) await deps.rescan()
    return res
  })

  ipcMain.handle('open-tool-folder', async (_e, toolId: string) => {
    const t = deps.getTools().find((x) => x.id === toolId)
    if (!t?._toolDir) return fail('not_found', 'This tool has no local folder.')
    const err = await shell.openPath(t._toolDir)
    return err ? fail('open_failed', err) : { ok: true }
  })

  // ─── Bring your own tools ────────────────────────────────────────────────

  const knownIds = (): Set<string> => {
    const ids = new Set(deps.getTools().map((t) => t.id))
    const ws = loadSettings().workspacePath
    if (ws) for (const id of existingToolIds(ws)) ids.add(id)
    return ids
  }

  const scanRoots = (): Array<{ id: string; label: string; dir: string }> =>
    loadSettings()
      .sources.filter((x) => (x.type === 'folder' || x.type === 'workspace') && x.enabled && x.path)
      .map((x) => ({ id: x.id, label: x.label || x.path!, dir: x.path! }))

  const scanUnmanaged = (): UnmanagedItem[] => {
    const ctx = context()
    const existingIds = knownIds()
    return scanRoots().flatMap((r) =>
      scanForUnmanaged(r.dir, { author: ctx.authorName, existingIds, sourceId: r.id, sourceLabel: r.label })
    )
  }

  ipcMain.handle('analyze-import', (_e, paths: string[], forceKindKey?: string) => {
    const workspaceTools = deps
      .getTools()
      .filter((t) => t._sourceType === 'workspace' && t._toolDir)
      .map((t) => ({ id: t.id, name: t.name, dir: t._toolDir as string }))
    return analyzeImports(paths, { author: context().authorName, existingIds: knownIds(), workspaceTools }, forceKindKey)
  })

  ipcMain.handle('pick-import-paths', async (e, mode: 'files' | 'folder'): Promise<string[]> => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts: Electron.OpenDialogOptions =
      mode === 'folder'
        ? { title: 'Add a tool folder', properties: ['openDirectory', 'multiSelections'] }
        : { title: 'Add tool files or zips', properties: ['openFile', 'multiSelections'] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled ? [] : res.filePaths
  })

  ipcMain.handle('import-tool', async (_e, req: ImportRequest): Promise<ImportResponse> => {
    const s = loadSettings()
    let targetDir = s.workspacePath
    if (req.targetSourceId) {
      const src = s.sources.find((x) => x.id === req.targetSourceId && x.type === 'folder' && x.path)
      if (src?.path) targetDir = src.path
    }
    if (!targetDir) return fail('no_workspace', 'Choose a workspace folder in Settings first.')
    const res = importPath(context(), {
      path: req.path,
      targetDir,
      kindKey: req.kindKey,
      overrides: req.overrides,
      existingIds: knownIds(),
    })
    if (!res.ok) return res
    await deps.rescan()
    return req.targetSourceId ? res : { ...res, ...(await autoInstall(res.manifest.id)) }
  })

  ipcMain.handle('get-unmanaged', (): UnmanagedItem[] => scanUnmanaged())

  ipcMain.handle('generate-manifest', async (_e, req: GenerateRequest): Promise<ImportResponse> => {
    const res = generateInPlace(context(), {
      path: req.path,
      kindKey: req.kindKey,
      overrides: req.overrides,
      existingIds: knownIds(),
    })
    if (res.ok) await deps.rescan()
    return res
  })

  ipcMain.handle('generate-all-manifests', async (): Promise<GenerateAllResponse> => {
    const ctx = context()
    const ids = knownIds()
    let generated = 0
    let needsReview = 0
    for (const item of scanUnmanaged()) {
      if (item.draft.confidence === 'low' || !item.draft.kindKey) {
        needsReview++
        continue
      }
      const res = generateInPlace(ctx, { path: item.path, existingIds: ids })
      if (res.ok) {
        ids.add(res.manifest.id)
        generated++
      } else {
        needsReview++
      }
    }
    if (generated) await deps.rescan()
    return { ok: true, generated, needsReview }
  })

  ipcMain.handle('ignore-unmanaged', async (_e, path: string) => {
    const root = scanRoots().find((r) => within(path, r.dir))
    if (!root) return fail('outside_source', 'That item is not inside a folder source.')
    return addToHubIgnore(root.dir, path)
  })

  ipcMain.handle('repair-manifest', async (_e, manifestPath: string): Promise<RepairResponse> => {
    const inSource = scanRoots().some((r) => within(manifestPath, r.dir))
    if (!inSource || basename(manifestPath) !== 'tool.manifest.json') {
      return fail('outside_source', 'Only manifests inside your folder sources can be repaired.')
    }
    const res = repairManifestFile(context(), manifestPath)
    if (res.ok && res.changed.length) await deps.rescan()
    return res
  })

  ipcMain.handle('open-workspace-folder', async () => {
    const s = loadSettings()
    if (!s.workspacePath) return fail('no_workspace', 'No workspace folder set.')
    const err = await shell.openPath(s.workspacePath)
    return err ? fail('open_failed', err) : { ok: true }
  })
}

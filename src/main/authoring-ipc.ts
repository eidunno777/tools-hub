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
import { basename, dirname, isAbsolute, join, relative, resolve } from 'path'
import { existsSync, rmSync, statSync } from 'fs'
import { loadSettings, patchSettings } from './services/settings-store'
import { getLinkedToolIds } from './services/install-ledger'
import { readEditFiles } from './services/tool-update'
import { EDIT_INLINE_CAP } from '../shared/ai-spec'
import { allKinds, buildManifestForKind, kindForManifest } from '../shared/tool-kinds'
import { installLocations } from './services/install-location'
import { isLink, isLinkStub } from './services/dev-link'
import { hostVersionLabel, resolveHostToolDir, toolHostTarget, hostTargetNeedsVersion, hostToolDirs } from './hosts/registry'
import { detectCloudRoots } from './services/cloud-folders'
import { inPlaceScope, type ScopeContext } from './services/sharing-scope'
import { isShareTarget } from '../shared/settings-types'
import { appVersionsFor, appDisplayName } from '../shared/app-versions'
import {
  analyzeImports,
  importPathMany,
  splitInPlace,
  inPlaceMoves,
  replaceToolFiles,
  importPath,
  generateInPlace,
  scanForUnmanaged,
  addToHubIgnore,
  repairManifestFile,
  fingerprintPath,
} from './services/tool-importer'
import type {
  McpClientId,
  McpConnectResult,
  UnmanagedItem,
  ImportRequest,
  ImportResponse,
  GenerateRequest,
  GenerateAllResponse,
  GenerateAllModes,
  ImportAnalysis,
  ImportBatchRequest,
  ImportBatchResponse,
  ImportBatchRow,
  InPlaceCheck,
  ImportMode,
  PlanGenerateAllResponse,
  SuggestedToolFolder,
  RepairResponse,
  UpdateToolRequest,
  UpdateToolResponse,
  EditContextResponse,
  ApiResult,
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
import { snapshotTool, listSnapshots, revertTool } from './services/tool-snapshots'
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
  /** Mark workspace tool ids as seen so the next rescan does not auto-install them. */
  markSeen: (ids: string[]) => void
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

function slugify(path: string): string {
  return path.replace(/[^a-zA-Z0-9]/g, '-').replace(/-+/g, '-').toLowerCase().slice(-40)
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
  // A folder an import registered is never picked for the artist; only when they chose it (defaultPublishTarget).
  const folders = s.sources.filter((x) => isShareTarget(x, s.defaultPublishTarget))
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
      if (!target) throw new Error('No team library is configured, so there is nothing to publish to. Publishing is only needed for sharing tools with other people; the tool is already usable from the workspace.')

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
    if (!target) return fail('no_target', 'Publishing needs a team library. Add one in Settings under Tool Sources, or skip publishing if you only use these tools yourself.')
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
    if (!target) return fail('no_target', 'No team library is configured.')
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
      return fail('not_editable', 'Only tools in your workspace or a team library can be edited.')
    }
    return editContext(t._toolDir, t._sourceType, t._sourceType === 'workspace' ? 'My tools' : t._sourceLabel ?? 'Shared folder')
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
    return editContext(dir, 'workspace', 'My tools')
  })

  /** The prompt is about to be copied: save the tool as it is, so Undo works even when the AI edits the files directly. */
  ipcMain.handle('begin-edit', (_e, toolId: string): ApiResult<{ snapshotId: string }> => {
    const t = workspaceTool(deps, toolId)
    if (!t?._toolDir) return fail('not_found', 'Only tools in your workspace can be edited.')
    try {
      return { ok: true, snapshotId: snapshotTool(t.id, t._toolDir, app.getPath('userData')).id }
    } catch (err) {
      return fail('snapshot_failed', `Could not save an undo point: ${(err as Error).message}`)
    }
  })

  /** What changed in the tool since the snapshot `begin-edit` took. */
  ipcMain.handle('get-edit-changes', (_e, toolId: string, snapshotId: string): ApiResult<{ added: string[]; removed: string[]; modified: string[] }> => {
    const t = workspaceTool(deps, toolId)
    if (!t?._toolDir) return fail('not_found', 'Tool not found in the workspace.')
    const snap = listSnapshots(toolId, app.getPath('userData')).find((s) => s.id === snapshotId)
    if (!snap) return fail('no_snapshot', 'The undo point is gone.')
    return { ok: true, ...diffToolDirs(t._toolDir, snap.dir) }
  })

  /** Go back to the state `begin-edit` saved. Several drops in one session share that one undo point. */
  ipcMain.handle('undo-edit', async (_e, toolId: string, snapshotId?: string): Promise<ApiResult<{ written: number; removed: number }>> => {
    const t = workspaceTool(deps, toolId)
    if (!t?._toolDir) return fail('not_found', 'Tool not found in the workspace.')
    if (snapshotId) {
      const snaps = listSnapshots(toolId, app.getPath('userData'))
      if (!snaps.some((s) => s.id === snapshotId)) return fail('no_snapshot', 'The undo point is gone.')
      for (const s of snaps) if (s.id > snapshotId) rmSync(s.dir, { recursive: true, force: true })
    }
    const res = revertTool(toolId, t._toolDir, app.getPath('userData'))
    if (!res.ok) return fail('revert_failed', res.error)
    await deps.rescan()
    await deps.relinkIfInstalled(toolId).catch(() => undefined)
    return { ok: true, written: res.written, removed: res.removed }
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

  const detectedApps = (): Promise<DetectedApps | undefined> =>
    deps.getInstallContext().then((c) => c.apps, () => undefined)

  /** A tool file/folder sits at the host's install path and the hub did not put it there (no link, no ledger entry). */
  const unmanagedInHost = (manifest: Partial<ToolManifest>, apps: DetectedApps | undefined): boolean => {
    if (!apps || !manifest.toolType || !manifest.installDetection) return false
    try {
      return installLocations(manifest as ToolManifest, apps).some((l) => !isLink(l.path) && !isLinkStub(l.path))
    } catch {
      return false
    }
  }

  const withInstalled = (it: ImportAnalysis, apps: DetectedApps | undefined): ImportAnalysis => {
    let manifest: Partial<ToolManifest> = it.draft.manifest
    if (it.alreadyManaged && !it.isFile && !it.isZip) manifest = (readRawManifest(it.path) as Partial<ToolManifest> | null) ?? manifest
    const split = it.split?.map((s) => withInstalled(s, apps))
    return { ...it, alreadyInstalled: !it.updatesToolId && unmanagedInHost(manifest, apps), ...(split ? { split } : {}) }
  }

  ipcMain.handle('analyze-import', async (_e, paths: string[], forceKindKey?: string, mode?: ImportMode) => {
    const workspaceTools = deps
      .getTools()
      .filter((t) => t._sourceType === 'workspace' && t._toolDir)
      .map((t) => ({ id: t.id, name: t.name, dir: t._toolDir as string }))
    const res = analyzeImports(paths, { author: context().authorName, existingIds: knownIds(), workspaceTools }, forceKindKey, mode)
    if (!res.ok) return res
    const apps = await detectedApps()
    return { ...res, items: res.items.map((it) => withInstalled(it, apps)) }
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
      mode: req.mode,
    })
    if (!res.ok) return res
    patchSettings({ importedOnce: true })
    // Import is library-only: installing is a separate click, so an existing host copy is never replaced here.
    deps.markSeen([res.manifest.id])
    await deps.rescan()
    return { ...res, installed: false }
  })

  ipcMain.handle('get-unmanaged', (): UnmanagedItem[] => scanUnmanaged())

  /** The folder source `path` belongs to (or is), if any. */
  const rootOf = (path: string): { id: string; label: string; dir: string } | undefined =>
    scanRoots().find((r) => within(path, r.dir) || resolve(r.dir) === resolve(path))

  ipcMain.handle('generate-manifest', async (_e, req: GenerateRequest): Promise<ImportResponse> => {
    const res = generateInPlace(context(), {
      path: req.path,
      kindKey: req.kindKey,
      overrides: req.overrides,
      existingIds: knownIds(),
      packageAll: true,
      sourceRoot: rootOf(req.path)?.dir,
    })
    if (res.ok) await deps.rescan()
    return res
  })

  /** Items "Generate all" would touch: confident ones with a known kind. */
  const generatable = (): { ready: UnmanagedItem[]; needsReview: number } => {
    const ready: UnmanagedItem[] = []
    let needsReview = 0
    for (const item of scanUnmanaged()) {
      if (item.draft.confidence === 'low' || !item.draft.kindKey) needsReview++
      else ready.push(item)
    }
    return { ready, needsReview }
  }

  const modeOf = (item: UnmanagedItem, modes?: GenerateAllModes): ImportMode =>
    modes?.[item.path] === 'split' && (item.looseCount ?? 0) >= 2 ? 'split' : 'package'

  ipcMain.handle('plan-generate-all', (_e, modes?: GenerateAllModes): PlanGenerateAllResponse => {
    const ctx = context()
    const ids = knownIds()
    const { ready, needsReview } = generatable()
    const sources = loadSettings().sources
    const manifests: Extract<PlanGenerateAllResponse, { ok: true }>['manifests'] = []
    const moves: string[] = []
    const shared = new Set<string>()
    for (const item of ready) {
      const mode = modeOf(item, modes)
      const moved = inPlaceMoves(item.path, { author: ctx.authorName, existingIds: ids }, mode)
      moves.push(...moved)
      if (mode === 'split') {
        for (const m of moved) {
          manifests.push({ path: m, name: basename(m).replace(/\.[^.]+$/, ''), kindKey: item.draft.kindKey as string, sourceLabel: item.sourceLabel, isFile: true })
        }
      } else {
        manifests.push({ path: item.path, name: item.name, kindKey: item.draft.kindKey as string, sourceLabel: item.sourceLabel, isFile: item.isFile })
      }
      if (sources.find((s) => s.id === item.sourceId)?.type === 'folder') shared.add(item.sourceLabel)
    }
    return { ok: true, manifests, moves, needsReview, sharedSources: [...shared] }
  })

  ipcMain.handle('generate-all-manifests', async (_e, modes?: GenerateAllModes): Promise<GenerateAllResponse> => {
    const ctx = context()
    const ids = knownIds()
    const { ready, needsReview: skipped } = generatable()
    let generated = 0
    let needsReview = skipped
    for (const item of ready) {
      const sourceRoot = rootOf(item.path)?.dir
      if (modeOf(item, modes) === 'split') {
        const res = splitInPlace(ctx, { path: item.path, existingIds: ids })
        if (res.ok) {
          for (const t of res.tools) ids.add(t.manifest.id)
          generated += res.tools.length
          needsReview += res.failures.length
        } else needsReview++
        continue
      }
      const res = generateInPlace(ctx, { path: item.path, existingIds: ids, packageAll: true, sourceRoot })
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

  // ─── Batch import ──────────────────────────────────────────────────────────

  ipcMain.handle('import-batch', async (_e, req: ImportBatchRequest): Promise<ImportBatchResponse> => {
    const items = Array.isArray(req?.items) ? req.items : []
    if (items.length === 0) return fail('nothing_to_import', 'Nothing was selected.')
    const s = loadSettings()
    const ctx = context()
    const ids = knownIds()
    const out = {
      added: [] as string[],
      updated: [] as string[],
      needsReview: [] as ImportBatchRow[],
      skipped: [] as ImportBatchRow[],
      errors: [] as ImportBatchRow[],
    }
    const classify = (path: string, res: { code: string; error: string }): void => {
      const row: ImportBatchRow = { path, toolIds: [], message: res.error, code: res.code }
      if (res.code === 'needs_host') out.needsReview.push(row)
      else if (['duplicate_id', 'already_there', 'has_manifest'].includes(res.code)) out.skipped.push(row)
      else out.errors.push(row)
    }
    const addIds = (list: ToolManifest[]): void => {
      for (const m of list) {
        ids.add(m.id)
        out.added.push(m.id)
      }
    }

    let sources = [...s.sources]
    let sourcesChanged = false
    /** The folder source that will contain `path`, registering its parent folder when none does. */
    const sourceRootFor = (path: string): { dir: string } | { error: string } => {
      const hit = sources.find(
        (x) => (x.type === 'folder' || x.type === 'workspace') && x.path && (within(path, x.path) || resolve(x.path) === resolve(path))
      )
      if (hit?.path) {
        if (!hit.enabled) {
          sources = sources.map((x) => (x === hit ? { ...x, enabled: true } : x))
          sourcesChanged = true
        }
        return { dir: hit.path }
      }
      const dir = dirname(path)
      if (dir === path || dirname(dir) === dir || resolve(dir) === resolve(homedir())) {
        return { error: 'That folder is too broad to register as a source. Choose "Copy into My Tools" instead.' }
      }
      sources = [
        ...sources,
        { id: slugify(dir), type: 'folder', path: dir, label: basename(dir) || dir, enabled: true, trust: 'untrusted', origin: 'import' },
      ]
      sourcesChanged = true
      return { dir }
    }

    const scopeCtx = req.placement === 'in-place' ? await scopeContext() : undefined
    const addFailures = (failures: Array<{ path: string; code: string; error: string }>): void => {
      for (const f of failures) out.errors.push({ path: f.path, toolIds: [], message: f.error, code: f.code })
    }

    for (const it of items) {
      if (it.fingerprint && fingerprintPath(it.path) !== it.fingerprint) {
        out.errors.push({ path: it.path, toolIds: [], message: 'These files changed after you reviewed them. Review them again.', code: 'changed' })
        continue
      }
      if (it.updatesToolId) {
        const t = workspaceTool(deps, it.updatesToolId)
        if (!t?._toolDir) {
          out.errors.push({ path: it.path, toolIds: [], message: 'That tool is no longer in your workspace.' })
          continue
        }
        try {
          snapshotTool(t.id, t._toolDir, app.getPath('userData'))
        } catch {
          /* an undo point is best-effort */
        }
        const r = replaceToolFiles({ path: it.path, toolDir: t._toolDir })
        if (r.ok) out.updated.push(t.id)
        else classify(it.path, r)
        continue
      }

      if (req.placement === 'copy') {
        if (!s.workspacePath) {
          out.errors.push({ path: it.path, toolIds: [], message: 'Choose a workspace folder in Settings first.' })
          continue
        }
        const r = importPathMany(ctx, {
          path: it.path,
          targetDir: s.workspacePath,
          kindKey: it.kindKey,
          overrides: it.overrides,
          mode: it.mode,
          existingIds: ids,
          expectedIds: it.expectedIds,
        })
        if (r.ok) {
          addIds(r.tools.map((t) => t.manifest))
          addFailures(r.failures)
        } else classify(it.path, r)
        continue
      }

      const scope = inPlaceScope(it.path, scopeCtx as ScopeContext)
      if (!scope.allowed) {
        out.errors.push({ path: it.path, toolIds: [], message: scope.message, code: `not_shareable_${scope.reason}` })
        continue
      }
      const root = sourceRootFor(it.path)
      if ('error' in root) {
        out.errors.push({ path: it.path, toolIds: [], message: root.error })
        continue
      }
      let isDir = false
      try {
        isDir = statSync(it.path).isDirectory()
      } catch {
        out.errors.push({ path: it.path, toolIds: [], message: 'That item no longer exists.' })
        continue
      }
      if (isDir && it.mode === 'split') {
        const r = splitInPlace(ctx, { path: it.path, kindKey: it.kindKey, existingIds: ids, expectedIds: it.expectedIds })
        if (r.ok) {
          addIds(r.tools.map((t) => t.manifest))
          addFailures(r.failures)
        } else classify(it.path, r)
      } else {
        const r = generateInPlace(ctx, {
          path: it.path,
          kindKey: it.kindKey,
          overrides: it.overrides,
          existingIds: ids,
          packageAll: true,
          sourceRoot: root.dir,
        })
        if (r.ok) addIds([r.manifest])
        else classify(it.path, r)
      }
    }

    const changed = out.added.length > 0 || out.updated.length > 0
    // Imported tools are the artist's own already-installed or not-yet-wanted tools: the rescan must not auto-install them.
    deps.markSeen(out.added)
    if (sourcesChanged || out.added.length > 0) {
      patchSettings({ ...(sourcesChanged ? { sources } : {}), ...(out.added.length > 0 ? { importedOnce: true } : {}) })
    }
    if (changed || sourcesChanged) await deps.rescan()
    return { ok: true, ...out }
  })

  /** Every folder a host app loads tools from, all targets and versions. */
  const allHostToolDirs = async (): Promise<string[]> => {
    const apps = await detectedApps()
    const dirs = new Set<string>()
    const probe = { id: 'probe', name: 'probe', description: '', author: '' }
    for (const kind of allKinds()) {
      const manifest = buildManifestForKind(kind, probe)
      const ht = toolHostTarget(manifest)
      if (!ht) continue
      const versions = hostTargetNeedsVersion(ht.hostId, ht.target) && apps ? appVersionsFor(manifest, apps) : [{ path: undefined }]
      for (const v of versions) for (const d of hostToolDirs(ht.hostId, ht.target, v.path)) dirs.add(d)
    }
    return [...dirs]
  }

  const scopeContext = async (): Promise<ScopeContext> => ({
    // The workspace counts: tools already in it are the artist's own and get their manifest in place.
    folderSources: loadSettings().sources.filter((x) => (x.type === 'folder' || x.type === 'workspace') && x.enabled && x.path).map((x) => x.path as string),
    cloudRoots: detectCloudRoots().map((r) => r.path),
    hostToolDirs: await allHostToolDirs(),
  })

  /** For the review modal: which of these paths may be managed where they are. */
  ipcMain.handle('check-in-place', async (_e, paths: string[]): Promise<InPlaceCheck[]> => {
    const ctx = await scopeContext()
    return (Array.isArray(paths) ? paths : []).map((path) => {
      const scope = inPlaceScope(path, ctx)
      return scope.allowed ? { path, allowed: true, via: scope.via, where: scope.label } : { path, allowed: false, message: scope.message }
    })
  })

  /** Script folders of detected host apps, offered as one-click picks for "bring existing tools". */
  ipcMain.handle('get-suggested-tool-folders', async (): Promise<SuggestedToolFolder[]> => {
    const apps = await detectedApps()
    if (!apps) return []
    const wanted = new Set(['scripts', 'scriptui', 'python', 'addons'])
    const seen = new Set<string>()
    const out: SuggestedToolFolder[] = []
    const probe = { id: 'probe', name: 'probe', description: '', author: '' }
    for (const kind of allKinds()) {
      const manifest = buildManifestForKind(kind, probe)
      const ht = toolHostTarget(manifest)
      if (!ht || !wanted.has(ht.target)) continue
      const label = kind.label.replace(/\s*[(-].*$/, '').trim()
      const versions = hostTargetNeedsVersion(ht.hostId, ht.target) ? appVersionsFor(manifest, apps) : [{ path: undefined, year: '', name: '' }]
      for (const v of versions) {
        const dir = resolveHostToolDir(ht.hostId, ht.target, v.path)
        if (!dir || seen.has(dir) || !existsSync(dir)) continue
        seen.add(dir)
        const ver = v.path ? hostVersionLabel(v.path) : ''
        out.push({ hostLabel: ver ? `${kind.hostLabel} ${ver}` : kind.hostLabel, label, path: dir })
      }
    }
    return out.slice(0, 12)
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

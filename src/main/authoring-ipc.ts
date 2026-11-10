import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { homedir, userInfo } from 'os'
import {
  connectMcp,
  disconnectMcp,
  configSnippet,
  getMcpStatus,
  type McpLaunch,
  type McpPaths,
} from './services/mcp-config'
import { unwatchFile, watchFile } from 'fs'
import { RESCAN_SIGNAL_FILE, startBridge } from './services/mcp-bridge'
import { basename, isAbsolute, join, relative } from 'path'
import { loadSettings } from './services/settings-store'
import {
  analyzeImports,
  importPath,
  generateInPlace,
  scanForUnmanaged,
  addToHubIgnore,
  repairManifestFile,
} from './services/tool-importer'
import type {
  McpClientId,
  UnmanagedItem,
  ImportRequest,
  ImportResponse,
  GenerateRequest,
  GenerateAllResponse,
  RepairResponse,
} from '../shared/authoring-types'
import {
  existingToolIds,
  createTool,
  publishTool,
  pullTool,
  validateToolDir,
  diffToolDirs,
  type AuthoringContext,
  type CreateToolSpec,
} from './services/tool-publisher'
import type { ToolManifest } from '../shared/types'
import type { BumpKind } from '../shared/semver'
import { getPublishRecord } from './services/publish-state'

interface Deps {
  getTools: () => ToolManifest[]
  /** Rescan sources and notify the renderer. */
  rescan: () => Promise<void>
  /** Install (or dev-install) a tool as if the user pressed Install. */
  install: (toolId: string, appPath?: string) => Promise<{ success: boolean; error?: string }>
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
  return { home: homedir(), platform: process.platform, appData: process.env.APPDATA }
}

function mcpLaunch(): McpLaunch {
  return {
    execPath: process.execPath,
    serverScript: join(__dirname, 'mcp-server.js'),
    userDataDir: app.getPath('userData'),
  }
}

function registerMcpHandlers(): void {
  ipcMain.handle('get-mcp-status', () => getMcpStatus(mcpPaths(), mcpLaunch()))
  ipcMain.handle('connect-mcp', (_e, ids: McpClientId[]) => connectMcp(ids, mcpPaths(), mcpLaunch()))
  ipcMain.handle('disconnect-mcp', (_e, ids: McpClientId[]) => disconnectMcp(ids, mcpPaths()))
  ipcMain.handle('get-mcp-snippet', () => configSnippet(mcpLaunch()))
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
    if (!target) return fail('no_target', 'Publishing needs a shared folder. Add one in Settings under Tools & Sources, or skip publishing if you only use these tools yourself.')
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
    return analyzeImports(paths, { author: context().authorName, existingIds: knownIds() }, forceKindKey)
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

import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, isAbsolute, join, relative } from 'path'
import { homedir } from 'os'
import type { AppVersion, ToolManifest } from '../../shared/types'
import type { HubSettings } from '../../shared/settings-types'
import { getKind, listKindHosts, kindsForHost } from '../../shared/tool-kinds'
import { hostDefToKinds, type HostTestResult } from '../../shared/host-defs'
import { buildSpecMarkdown } from '../../shared/ai-spec'
import { scanForManifests, validateManifest } from './catalog-scanner'
import { MANIFEST_FILE, createTool, readRawManifest, validateToolDir, writeRawManifest } from './tool-publisher'
import { listToolFiles } from './tool-files'
import { readEditFiles, updateToolFiles, type IncomingFile } from './tool-update'
import { inferTool, invalidKeysFromErrors, repairManifest } from './tool-inferrer'
import { detectApps } from './app-detector'
import { detectGenericHosts } from '../hosts/registry'
import { hostLocations, refreshCustomHosts, saveHostDef, testHostDef } from '../hosts/custom-hosts'
import { checkPaths, findAppOnComputer } from '../hosts/host-discovery'
import { RESCAN_SIGNAL_FILE } from './mcp-bridge'

/**
 * Transport-free core of the Tools Hub MCP server: tool definitions and a
 * JSON-RPC dispatcher. Pure Node (no electron) so it runs under
 * ELECTRON_RUN_AS_NODE=1 and is unit-testable. Actions that need the running
 * app (dev install, publish with confirmation) go through the `bridge`.
 */

export const MCP_SERVER_NAME = 'tools-hub'
export const MCP_SERVER_VERSION = '1.0.0'

export interface BridgeClient {
  call(method: string, params: unknown, timeoutMs?: number): Promise<unknown>
}

export interface McpDeps {
  /** Electron userData folder holding settings.json. */
  userDataDir: string
  bridge: BridgeClient
}

interface JsonRpcRequest {
  jsonrpc?: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string }
}

// ─── Settings + lookup ───────────────────────────────────────────────────────

export function readSettingsFile(userDataDir: string): Partial<HubSettings> {
  try {
    return JSON.parse(readFileSync(join(userDataDir, 'settings.json'), 'utf-8')) as Partial<HubSettings>
  } catch {
    return {}
  }
}

function authorOf(s: Partial<HubSettings>): string {
  return s.authorName?.trim() || process.env.USERNAME || process.env.USER || 'Unknown'
}

function signalRescan(userDataDir: string): void {
  try {
    mkdirSync(userDataDir, { recursive: true })
    writeFileSync(join(userDataDir, RESCAN_SIGNAL_FILE), String(Date.now()))
  } catch {
    /* the hub also rescans on focus, so a missing signal is harmless */
  }
}

interface LocalTool {
  manifest: ToolManifest
  dir: string
  source: 'workspace' | 'folder'
}

async function listLocalTools(s: Partial<HubSettings>): Promise<LocalTool[]> {
  const out: LocalTool[] = []
  const seen = new Set<string>()
  const roots: Array<{ dir: string; source: LocalTool['source'] }> = []
  if (s.workspacePath) roots.push({ dir: s.workspacePath, source: 'workspace' })
  for (const src of s.sources ?? []) {
    if (src.type === 'folder' && src.enabled && src.path) roots.push({ dir: src.path, source: 'folder' })
  }
  for (const r of roots) {
    for (const m of await scanForManifests(r.dir)) {
      if (!m._toolDir || seen.has(`${r.source}:${m.id}`)) continue
      seen.add(`${r.source}:${m.id}`)
      out.push({ manifest: m, dir: m._toolDir, source: r.source })
    }
  }
  return out
}

// ─── Tool results ────────────────────────────────────────────────────────────

class ToolError extends Error {}

function textResult(value: unknown): { content: Array<{ type: 'text'; text: string }>; isError?: boolean } {
  return { content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }
}

function errorResult(message: string): ReturnType<typeof textResult> {
  return { ...textResult(message), isError: true }
}

function str(args: Record<string, unknown>, key: string, required = true): string {
  const v = args[key]
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (required) throw new ToolError(`Missing required argument "${key}".`)
  return ''
}

// ─── Tool definitions ────────────────────────────────────────────────────────

const HOST_SCHEMA_HELP =
  'Host definition: { id (kebab-case), displayName, icon?, color?, detect?: { exists?: [paths], scan?: [folders], match?: regex, version?: regex }, targets: { <name>: { type?: "folder"|"file", extension? (file targets), path: string | { windows, mac }, label?, summary?, setup? (what the user does after installing so the app loads it) } }, notes? (for agents building tools: scripting language/API, how tools load, gotchas), docs? [urls] }. Path variables: {home} {documents} {appData} {programFiles} {installPath} {version}, or a leading ~.'

export const MCP_TOOLS = [
  {
    name: 'get_spec',
    description:
      'Returns the Tools Hub tool format: manifest rules and the table of tool kinds. Read this before writing a tool by hand.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_hosts',
    description:
      'Lists supported host apps (After Effects, Cinema 4D, Blender, and any custom hosts from hosts/*.json), the tool kinds each supports, and which are installed on this machine. Also returns problems found in host files. If the app the user wants is not listed, add it with create_host.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'find_app',
    description:
      'Looks for an app on this computer before you write a host definition: folders that seem to belong to it (with what they contain) and sub-folders that look installable (scripts, plugins, presets, skills...). Use it to ground what you know about the app in what is really installed here.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'App name, e.g. "Ableton Live".' } },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'check_paths',
    description:
      'Resolves path templates (or absolute paths) on this computer and reports whether each exists and what it contains. Use it to confirm the folders you plan to put in a host definition.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' }, description: 'Up to 30 paths, e.g. "{documents}/Ableton/User Library".' },
        installPath: { type: 'string', description: 'Value for {installPath}, if any path uses it.' },
      },
      required: ['paths'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_host',
    description: `Adds a host app so tools can be made for software Tools Hub does not know yet (developer/AI tools such as Cursor or Claude Code, or other creative apps). Writes hosts/<id>.json; each target becomes a kind named <id>-<target>. ${HOST_SCHEMA_HELP} Returns the new kinds and where each target resolves on this machine.`,
    inputSchema: {
      type: 'object',
      properties: {
        host: { type: 'object', description: 'The host definition.' },
        scope: { type: 'string', enum: ['workspace', 'personal'], description: 'workspace (default): saved in the workspace so it can be shared with it. personal: this computer only.' },
      },
      required: ['host'],
      additionalProperties: false,
    },
  },
  {
    name: 'validate_host',
    description:
      'Checks a host definition and dry-runs it: reports errors, detected installs of the app, and the folder each target would install into (and whether it exists). Pass host to check a draft, hostId to check a saved one, or nothing to check every host file.',
    inputSchema: {
      type: 'object',
      properties: {
        host: { type: 'object', description: 'A host definition to check without saving.' },
        hostId: { type: 'string', description: 'Id of a saved custom host.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_tools',
    description: 'Lists tools in the user workspace and shared folders with id, name, version and location.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_tool',
    description:
      'Creates a tool in the user workspace from a kind template, optionally replacing starter files with your own. The tool appears in Tools Hub as a draft. Call validate_tool afterwards.',
    inputSchema: {
      type: 'object',
      properties: {
        kindKey: { type: 'string', description: 'Tool kind key from list_hosts, e.g. ae-script, blender-addon, or <hostId>-<target> for a custom host.' },
        name: { type: 'string', description: 'Display name; also becomes the folder name.' },
        description: { type: 'string' },
        id: { type: 'string', description: 'Optional kebab-case id. Defaults to the name.' },
        files: {
          type: 'array',
          description: 'Payload files to write into the tool folder (replace the starter files). Paths are relative to the tool folder.',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, content: { type: 'string' } },
            required: ['path', 'content'],
          },
        },
        manifest: { type: 'object', description: 'Manifest fields to merge over the template (e.g. icon, description).' },
      },
      required: ['kindKey', 'name'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_tool',
    description:
      'Reads an existing tool: its manifest, location and the text of its files. Call this before changing a tool, then use update_tool.',
    inputSchema: {
      type: 'object',
      properties: { toolId: { type: 'string' } },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_tool',
    description:
      'Changes an existing workspace tool in place: writes the given files (full contents), validates the result and keeps the tool id and version. Files you do not list stay as they are. Shared-folder tools cannot be changed this way; the user makes an editable copy with "Edit with AI" in Tools Hub.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        files: {
          type: 'array',
          description: 'Files to write, replacing existing ones. Paths are relative to the tool folder.',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, content: { type: 'string' } },
            required: ['path', 'content'],
          },
        },
        manifest: { type: 'object', description: 'Manifest fields to merge over the current manifest. id and version cannot be changed.' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'validate_tool',
    description:
      'Checks a tool against the manifest schema and re-detects its type from the files. Returns errors, warnings and suggested fixes. Pass fix=true to apply safe fixes (fills missing or invalid manifest fields only).',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        fix: { type: 'boolean', description: 'Apply the suggested manifest fixes.' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'dev_install',
    description:
      'Installs a workspace tool into its host app for testing (live link when possible). Requires the Tools Hub app to be running.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        appPath: { type: 'string', description: 'Host app install path when several versions are installed.' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'publish_tool',
    description:
      'Publishes a workspace tool to the shared folder. The user must approve a confirmation dialog in Tools Hub. Requires the app to be running.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        bump: { type: 'string', enum: ['patch', 'minor', 'major', 'none'], description: 'Defaults to patch.' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
] as const

// ─── Tool handlers ───────────────────────────────────────────────────────────

function hostInstalls(host: string, apps: ReturnType<typeof detectApps>, generic: Record<string, AppVersion[]>): AppVersion[] {
  if (host === 'aftereffects') return apps.afterEffects
  if (host === 'cinema4d') return apps.cinema4d
  if (host === 'houdini') return apps.houdini
  return generic[host] ?? []
}

async function listHosts(deps: McpDeps): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  const overrides = s.hostOverrides ?? {}
  const apps = detectApps(overrides)
  const generic = await detectGenericHosts(overrides)
  const loaded = refreshCustomHosts(s, deps.userDataDir)
  const custom = new Map(loaded.hosts.map((h) => [h.def.id, h]))
  return {
    hosts: listKindHosts().map((h) => ({
      id: h.id,
      label: h.label,
      custom: custom.has(h.id),
      ...(custom.has(h.id)
        ? {
            file: custom.get(h.id)!.file,
            location: custom.get(h.id)!.locationLabel,
            notes: custom.get(h.id)!.def.notes,
            docs: custom.get(h.id)!.def.docs,
          }
        : {}),
      installed: hostInstalls(h.id, apps, generic).map((a) => ({ name: a.name, path: a.path })),
      kinds: kindsForHost(h.id).map((k) => ({ key: k.key, label: k.label, toolType: k.toolType, summary: k.summary, afterInstall: k.howToTest })),
    })),
    issues: loaded.issues.map((i) => ({ file: i.file, errors: i.errors })),
  }
}

function summarizeTest(r: HostTestResult): Record<string, unknown> {
  return {
    installs: r.installs,
    targets: r.targets.map((t) => ({
      target: t.name,
      needsVersion: t.needsVersion,
      resolvesTo: t.paths.map((p) => ({ ...(p.label ? { version: p.label } : {}), path: p.path, exists: p.exists })),
    })),
  }
}

async function createHostHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  if (!args.host || typeof args.host !== 'object') throw new ToolError('Missing required argument "host" (an object).')
  const scope = str(args, 'scope', false) === 'personal' ? 'personal' : 'workspace'
  const loc = hostLocations(s, deps.userDataDir).find((l) => l.origin === scope)
  if (!loc) throw new ToolError('No workspace folder is set. Ask the user to choose one in Tools Hub (Settings), or use scope "personal".')

  const res = saveHostDef(args.host, loc.dir, s, deps.userDataDir)
  if (!res.ok) throw new ToolError(res.errors.join('\n'))
  const loaded = refreshCustomHosts(s, deps.userDataDir)
  signalRescan(deps.userDataDir)

  const saved = loaded.hosts.find((h) => h.file === res.file)
  if (!saved) throw new ToolError(`Saved ${res.file} but it did not load: ${loaded.issues.map((i) => i.errors.join(' ')).join(' ')}`)
  const { result } = await testHostDef(saved.def, s.hostOverrides ?? {})
  return {
    hostId: saved.def.id,
    file: res.file,
    kinds: hostDefToKinds(saved.def).map((k) => k.key),
    resolved: result ? summarizeTest(result) : undefined,
    next: 'Check "resolved": each target path should be where the app really reads from. If one is wrong, call create_host again with the same id to replace the file. Then call create_tool with one of the kinds.',
  }
}

async function validateHostHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  const loaded = refreshCustomHosts(s, deps.userDataDir)
  const overrides = s.hostOverrides ?? {}

  if (args.host !== undefined) {
    const { result, errors } = await testHostDef(args.host, overrides)
    return { valid: errors.length === 0, errors, ...(result ? summarizeTest(result) : {}) }
  }
  const wanted = str(args, 'hostId', false)
  if (wanted) {
    const h = loaded.hosts.find((x) => x.def.id === wanted)
    if (!h) throw new ToolError(`No custom host "${wanted}". Call list_hosts.`)
    const { result, errors } = await testHostDef(h.def, overrides)
    return { hostId: wanted, file: h.file, valid: errors.length === 0, errors, ...(result ? summarizeTest(result) : {}) }
  }
  const hosts = await Promise.all(
    loaded.hosts.map(async (h) => {
      const { result, errors } = await testHostDef(h.def, overrides)
      return { hostId: h.def.id, file: h.file, valid: errors.length === 0, errors, ...(result ? summarizeTest(result) : {}) }
    })
  )
  return { hosts, issues: loaded.issues.map((i) => ({ file: i.file, errors: i.errors })) }
}

function safeJoin(base: string, rel: string): string {
  const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '')
  const target = join(base, ...norm.split('/'))
  const back = relative(base, target)
  if (!norm || back.startsWith('..') || isAbsolute(back)) throw new ToolError(`Path "${rel}" is outside the tool folder.`)
  return target
}

async function createToolHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  if (!s.workspacePath) throw new ToolError('No workspace folder is set. Ask the user to choose one in Tools Hub (Settings).')
  const kindKey = str(args, 'kindKey')
  if (!getKind(kindKey)) throw new ToolError(`Unknown kindKey "${kindKey}". Call list_hosts for valid keys.`)

  const res = createTool(
    { stateDir: deps.userDataDir, authorName: authorOf(s) },
    s.workspacePath,
    { kindKey, name: str(args, 'name'), description: str(args, 'description', false), id: str(args, 'id', false) || undefined }
  )
  if (!res.ok) throw new ToolError(res.error)

  const written: string[] = []
  const files = Array.isArray(args.files) ? (args.files as Array<{ path?: unknown; content?: unknown }>) : []
  for (const f of files) {
    if (typeof f.path !== 'string' || typeof f.content !== 'string') throw new ToolError('Each file needs string "path" and "content".')
    if (f.path.replace(/\\/g, '/') === MANIFEST_FILE) throw new ToolError('Use the "manifest" argument to change manifest fields.')
    const to = safeJoin(res.toolDir, f.path)
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, f.content)
    written.push(f.path)
  }

  let manifestErrors: string[] = []
  if (args.manifest && typeof args.manifest === 'object') {
    const merged = { ...(res.manifest as unknown as Record<string, unknown>), ...(args.manifest as Record<string, unknown>) }
    writeRawManifest(res.toolDir, merged)
    manifestErrors = validateManifest(merged)
  }

  signalRescan(deps.userDataDir)
  return {
    toolId: (readRawManifest(res.toolDir)?.id as string) ?? res.manifest.id,
    toolDir: res.toolDir,
    files: [...new Set([...res.files, ...written])],
    howToTest: res.howToTest,
    binary: res.binary,
    manifestErrors,
    next: 'Call validate_tool, then dev_install so the tool is ready to test in the host app (workspace tools are live-linked). Publishing is the user\'s decision.',
  }
}

const GET_TOOL_MAX_FILE_BYTES = 128 * 1024

async function getToolHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const id = str(args, 'toolId')
  const tool = (await listLocalTools(readSettingsFile(deps.userDataDir))).find((t) => t.manifest.id === id)
  if (!tool) throw new ToolError(`No tool with id "${id}" found in the workspace or folder sources. Call list_tools.`)
  return {
    toolId: id,
    location: tool.source,
    dir: tool.dir,
    manifest: readRawManifest(tool.dir),
    files: readEditFiles(tool.dir, GET_TOOL_MAX_FILE_BYTES).map((f) =>
      f.text === undefined ? { path: f.path, size: f.size, note: 'binary or too large to show' } : { path: f.path, size: f.size, content: f.text }
    ),
    next: tool.source === 'workspace' ? 'Change it with update_tool, then validate_tool.' : 'This is a shared-folder tool. Ask the user to use "Edit with AI" in Tools Hub to make an editable copy first.',
  }
}

async function updateToolHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  const id = str(args, 'toolId')
  const found = (await listLocalTools(s)).filter((t) => t.manifest.id === id)
  const tool = found.find((t) => t.source === 'workspace')
  if (!tool) {
    throw new ToolError(
      found.length
        ? `"${id}" is a shared-folder tool. Ask the user to click "Edit with AI" on it in Tools Hub to make an editable copy in the workspace.`
        : `No tool with id "${id}" found in the workspace. Call list_tools.`
    )
  }

  const incoming: IncomingFile[] = []
  const files = Array.isArray(args.files) ? (args.files as Array<{ path?: unknown; content?: unknown }>) : []
  for (const f of files) {
    if (typeof f.path !== 'string' || typeof f.content !== 'string') throw new ToolError('Each file needs string "path" and "content".')
    if (f.path.replace(/\\/g, '/') === MANIFEST_FILE) throw new ToolError('Use the "manifest" argument to change manifest fields.')
    const content = f.content
    incoming.push({ rel: f.path, read: () => Buffer.from(content) })
  }
  if (args.manifest && typeof args.manifest === 'object') {
    const merged = { ...(readRawManifest(tool.dir) ?? {}), ...(args.manifest as Record<string, unknown>) }
    incoming.push({ rel: MANIFEST_FILE, read: () => Buffer.from(JSON.stringify(merged)) })
  }
  if (incoming.length === 0) throw new ToolError('Nothing to update. Pass "files" and/or "manifest".')

  const res = updateToolFiles(tool.dir, incoming)
  if (!res.ok) throw new ToolError(res.details?.length ? `${res.error} ${res.details.join('; ')}` : res.error)

  signalRescan(deps.userDataDir)
  const report = validateToolDir(tool.dir)
  return {
    toolId: id,
    changed: res.changed,
    skippedPaths: res.skipped,
    version: res.manifest.version,
    valid: report.errors.length === 0,
    errors: report.errors,
    warnings: report.warnings,
    next: 'Call validate_tool if there are errors. Workspace tools installed as a live link show the change straight away; otherwise call dev_install to reinstall. Do not publish unless the user asks.',
  }
}

async function validateToolHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  const id = str(args, 'toolId')
  const tool = (await listLocalTools(s)).find((t) => t.manifest.id === id)
  if (!tool) throw new ToolError(`No tool with id "${id}" found in the workspace or folder sources.`)

  const report = validateToolDir(tool.dir)
  const raw = readRawManifest(tool.dir)
  const files = listToolFiles(tool.dir).filter((f) => f !== MANIFEST_FILE)
  const inferred = inferTool({
    name: tool.manifest.name,
    files,
    read: (rel) => {
      try {
        return readFileSync(join(tool.dir, ...rel.split('/')), 'utf-8').slice(0, 64 * 1024)
      } catch {
        return null
      }
    },
    author: authorOf(s),
  })

  const warnings = [...report.warnings]
  const declared = raw?.toolType
  const inferredType = inferred.kindKey ? getKind(inferred.kindKey)?.toolType : undefined
  if (inferred.kindKey && inferred.confidence !== 'low' && inferredType && declared && inferredType !== declared) {
    warnings.push(`Files look like "${inferred.kindKey}" (${inferredType}) but the manifest says toolType "${String(declared)}".`)
  }

  let suggestedFixes: string[] = []
  let applied: string[] = []
  if (raw && report.errors.length) {
    const fix = repairManifest(raw, inferred, invalidKeysFromErrors(report.errors))
    suggestedFixes = fix.changed
    if (args.fix === true && fix.changed.length) {
      writeRawManifest(tool.dir, fix.manifest)
      applied = fix.changed
      signalRescan(deps.userDataDir)
    }
  }

  const after = applied.length ? validateToolDir(tool.dir) : report
  return {
    toolId: id,
    valid: after.errors.length === 0,
    errors: after.errors,
    warnings,
    detected: { kindKey: inferred.kindKey ?? null, confidence: inferred.confidence, reasons: inferred.reasons },
    suggestedFixes,
    applied,
  }
}

async function bridgeCall(deps: McpDeps, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
  try {
    return await deps.bridge.call(method, params, timeoutMs)
  } catch (err) {
    throw new ToolError((err as Error).message)
  }
}

export async function callTool(deps: McpDeps, name: string, args: Record<string, unknown>): Promise<ReturnType<typeof textResult>> {
  try {
    // Hosts are plain files the user or another agent may have just edited: reload before every call.
    refreshCustomHosts(readSettingsFile(deps.userDataDir), deps.userDataDir)
    switch (name) {
      case 'get_spec':
        return textResult(buildSpecMarkdown())
      case 'list_hosts':
        return textResult(await listHosts(deps))
      case 'find_app':
        return textResult(findAppOnComputer(str(args, 'name')))
      case 'check_paths': {
        const paths = args.paths
        if (!Array.isArray(paths) || paths.some((p) => typeof p !== 'string')) throw new ToolError('"paths" must be an array of strings.')
        return textResult(checkPaths(paths as string[], str(args, 'installPath', false) || undefined))
      }
      case 'create_host':
        return textResult(await createHostHandler(deps, args))
      case 'validate_host':
        return textResult(await validateHostHandler(deps, args))
      case 'list_tools': {
        const tools = await listLocalTools(readSettingsFile(deps.userDataDir))
        return textResult(
          tools.map((t) => ({
            id: t.manifest.id,
            name: t.manifest.name,
            version: t.manifest.version,
            toolType: t.manifest.toolType,
            location: t.source,
            dir: t.dir,
          }))
        )
      }
      case 'create_tool':
        return textResult(await createToolHandler(deps, args))
      case 'get_tool':
        return textResult(await getToolHandler(deps, args))
      case 'update_tool':
        return textResult(await updateToolHandler(deps, args))
      case 'validate_tool':
        return textResult(await validateToolHandler(deps, args))
      case 'dev_install':
        return textResult(await bridgeCall(deps, 'dev_install', { toolId: str(args, 'toolId'), appPath: str(args, 'appPath', false) || undefined }, 5 * 60_000))
      case 'publish_tool':
        return textResult(await bridgeCall(deps, 'publish_tool', { toolId: str(args, 'toolId'), bump: str(args, 'bump', false) || 'patch' }, 5 * 60_000))
      default:
        return errorResult(`Unknown tool "${name}".`)
    }
  } catch (err) {
    return errorResult(err instanceof ToolError ? err.message : `Unexpected error: ${(err as Error).message}`)
  }
}

// ─── JSON-RPC dispatch ───────────────────────────────────────────────────────

const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

/** Handle one JSON-RPC message. Returns null for notifications. */
export async function handleRpc(deps: McpDeps, msg: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  const id = msg.id ?? null
  const isNotification = msg.id === undefined
  const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result })
  const err = (code: number, message: string): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } })

  switch (msg.method) {
    case 'initialize': {
      const wanted = typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : ''
      return ok({
        protocolVersion: SUPPORTED_PROTOCOLS.includes(wanted) ? wanted : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
        instructions:
          'Create tools for creative apps in the Tools Hub workspace. Call list_hosts, then create_tool, then validate_tool. If the host app is not listed (any software with a tools/plugins/skills folder), look it up with find_app and check_paths, then add it with create_host. Follow the afterInstall of each kind when telling the user how to try a tool. To change an existing tool call get_tool, then update_tool (never create a copy). Use publish_tool only when the user asks to share.',
      })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: MCP_TOOLS })
    case 'tools/call': {
      const name = typeof msg.params?.name === 'string' ? msg.params.name : ''
      const args = (msg.params?.arguments as Record<string, unknown> | undefined) ?? {}
      return ok(await callTool(deps, name, args))
    }
    default:
      if (isNotification || msg.method.startsWith('notifications/')) return null
      return err(-32601, `Method not found: ${msg.method}`)
  }
}

/** Default userData folder when the hub did not pass TOOLS_HUB_USER_DATA. */
export function defaultUserDataDir(): string {
  const name = 'tools-hub'
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), name)
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', name)
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), name)
}
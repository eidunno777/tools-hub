import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'fs'
import { dirname, isAbsolute, join, relative, resolve } from 'path'
import { homedir } from 'os'
import type { AppVersion, ToolManifest } from '../../shared/types'
import type { HubSettings } from '../../shared/settings-types'
import { allKinds, getHostKnowledge, getKind, kindForManifest, listKindHosts, kindsForHost } from '../../shared/tool-kinds'
import { hostDefToKinds, validateHostDef, type HostTestResult } from '../../shared/host-defs'
import { dangerousTargetError } from '../hosts/dangerous-paths'
import { buildKindRecipe, buildSpecMarkdown } from '../../shared/ai-spec'
import { scanForManifests, validateManifest } from './catalog-scanner'
import { MANIFEST_FILE, createTool, readRawManifest, validateToolDir, writeRawManifest } from './tool-publisher'
import { isDirectory, lineEndingFor, listToolFiles, loadToolIgnore, normalizeLineEndings, resolveInsideToolDir } from './tool-files'
import { FromPathError, collectFromPath, sha256File, verifyToolFiles, type SourceFile } from './mcp-files'
import { applyToolUpdate, planToolUpdate, readEditFiles, type IncomingFile } from './tool-update'
import { validatePayload } from './payload-validation'
import { analyzeImports, generateInPlace, importPathMany, splitInPlace } from './tool-importer'
import { markSeen } from './workspace-seen'
import { headlessTargetFor, runHeadlessTest } from './headless-test'
import { listSnapshots, revertTool, snapshotTool } from './tool-snapshots'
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

const FROM_PATH_SCHEMA = {
  description:
    'Copy files from this computer instead of sending contents: an absolute folder path (its files keep their relative paths; .git, node_modules, .env and other never-stored files are skipped), an absolute file path (lands at the tool root), or a list of those and { from, to } entries (to = destination folder, or destination path for a file). Write the files with your own file tools first. A tool.manifest.json in the folder is merged like "manifest" (id and version are kept on update).',
  anyOf: [
    { type: 'string' },
    {
      type: 'array',
      items: {
        anyOf: [
          { type: 'string' },
          { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from'], additionalProperties: false },
        ],
      },
    },
  ],
}

export const MCP_TOOLS = [
  {
    name: 'get_workspace',
    description:
      'Returns the Tools Hub workspace folder (where workspace tools live), whether Tools Hub can write to it, the team libraries, and how to hand files over. If your own file tools can write anywhere Tools Hub can read, write the tool files there and pass that folder as fromPath to create_tool / update_tool instead of sending contents.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_spec',
    description:
      'Returns the Tools Hub tool format. Pass "kind" (e.g. "blender-addon", "os-installer") for just that kind: a ready-to-copy manifest, payload layout, host notes, docs and, for installer tools, the installer conventions. Without "kind" it returns the full spec with every kind (large).',
    inputSchema: {
      type: 'object',
      properties: { kind: { type: 'string', description: 'Kind key from list_hosts.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'list_hosts',
    description:
      'Lists supported host apps (built-in and custom hosts from hosts/*.json) briefly: id, label, kind keys and whether the app is installed here. Call get_host (or pass hostId) for a host\'s scripting notes, docs and kind details before writing code for it. If the app the user wants is not listed, add it with create_host.',
    inputSchema: {
      type: 'object',
      properties: {
        hostId: { type: 'string', description: 'Return the full details of this one host (same as get_host).' },
        verbose: { type: 'boolean', description: 'Full details for every host (large).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_host',
    description:
      'Full details for one host app: notes (scripting language/API, how tools load, gotchas), docs links, where it is installed, and each kind with its summary, notes and what the user does after install.',
    inputSchema: {
      type: 'object',
      properties: { hostId: { type: 'string' } },
      required: ['hostId'],
      additionalProperties: false,
    },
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
    description:
      'Lists tools in the user workspace and team libraries, one compact row each: id, name, version, kind, location ("workspace" or "folder" = team library). A tool in both appears once as "workspace" with inSharedFolder (and sharedVersion when it differs). installState appears when Tools Hub is running. Filter with host, kind, location and query. verbose=true returns the old full rows (dir, toolType, host, one row per copy).',
    inputSchema: {
      type: 'object',
      properties: {
        host: { type: 'string', description: 'Host id, e.g. houdini, aftereffects, os.' },
        kind: { type: 'string', description: 'Kind key, e.g. os-installer.' },
        location: { type: 'string', enum: ['workspace', 'folder'], description: 'workspace, or folder (a team library).' },
        query: { type: 'string', description: 'Case-insensitive text matched against id, name and description.' },
        verbose: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'scan_folder',
    description:
      'Looks inside a folder (or at a file or zip) of tools the user already has and reports what Tools Hub would make of it, without changing anything: one entry per tool found with its detected kind, confidence, reasons, file count and whether it already has a manifest. A folder of 2+ loose scripts is reported as one package ("mode": "package") with "split" listing the scripts it could become as separate tools. Grouping folders (Studio/App/Tool) are walked up to 3 levels. Call this before import_tools.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path of a folder, script or zip on this computer.' },
        kind: { type: 'string', description: 'Force this kind key for items that cannot be recognised.' },
        mode: { type: 'string', enum: ['package', 'split'], description: 'How a folder of loose scripts is read. Default package.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'import_tools',
    description:
      'Brings tools the user already has into Tools Hub. placement "copy" (default) copies each path into the workspace and never touches the original. placement "in-place" writes manifests where the files are, but only inside the workspace or a team library the user already added in Tools Hub (loose files move into their own folder); it cannot register new folders. A folder of 2+ loose scripts becomes ONE tool holding all of them (mode "package", default) or one tool per script (mode "split"). Nothing is installed: use dev_install, and warn the user when a copy of the script already sits in the host app. Run scan_folder first and validate_tool on the results.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: { type: 'array', items: { type: 'string' }, description: 'Absolute paths of folders, scripts or zips (up to 50).' },
        placement: { type: 'string', enum: ['copy', 'in-place'] },
        mode: { type: 'string', enum: ['package', 'split'] },
        kindKey: { type: 'string', description: 'Force this kind key for items that cannot be recognised.' },
      },
      required: ['paths'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_tool',
    description:
      'Creates a tool in the user workspace (call get_workspace for its path). Give the payload as fromPath (files you already wrote on this computer; preferred, nothing is re-typed) or inline "files". With fromPath, or with only "manifest", no starter files are written; with neither, the kind\'s starter files are. .bat/.cmd are written with CRLF and .sh with LF. The tool appears in Tools Hub as a draft. Call validate_tool afterwards.',
    inputSchema: {
      type: 'object',
      properties: {
        kindKey: { type: 'string', description: 'Tool kind key from list_hosts, e.g. ae-script, blender-addon, or <hostId>-<target> for a custom host.' },
        name: { type: 'string', description: 'Display name; also becomes the folder name.' },
        description: { type: 'string' },
        id: { type: 'string', description: 'Optional kebab-case id. Defaults to the id in a fromPath manifest, else the name.' },
        fromPath: FROM_PATH_SCHEMA,
        files: {
          type: 'array',
          description: 'Payload files to write into the tool folder, with full contents. Paths are relative to the tool folder. Written after fromPath.',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, content: { type: 'string' } },
            required: ['path', 'content'],
          },
        },
        manifest: { type: 'object', description: 'Manifest fields to merge over the template (e.g. icon, description, platformInstaller).' },
        starterFiles: { type: 'boolean', description: 'Force the kind\'s starter files on (true) or off (false).' },
      },
      required: ['kindKey', 'name'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_tool',
    description:
      'Reads an existing tool: its manifest, location, folder and files with size and sha256. Call this before changing a tool, then use update_tool. listOnly=true skips file contents (use it to check what is there); "paths" limits which files are returned.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Only return these files. Each entry is an exact path, a folder ending in "/", or a pattern with * and ** (e.g. "scripts/**/*.py").',
        },
        listOnly: { type: 'boolean', description: 'Return path, size and sha256 per file, without contents.' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'verify_files',
    description:
      'Checks a tool\'s files without downloading them. Pass "files" ({ "<path>": "<sha256>" }) or fromPath (a folder or files on this computer to compare against). Returns how many match, which differ or are missing, which differ only in the line endings the hub normalises, and (fromPath) files in the tool that the source does not have. The manifest is skipped in fromPath mode because the hub rewrites it.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        files: { type: 'object', additionalProperties: { type: 'string' }, description: 'Map of tool-relative path to expected sha256 (hex).' },
        fromPath: FROM_PATH_SCHEMA,
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_file',
    description:
      'Reads one file inside a tool folder (any tool in the workspace or team libraries), for files too large for get_tool or to read part of a file. Paths outside the tool folder, and files the hub never stores (.env, node_modules...), are refused.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        path: { type: 'string', description: 'Path relative to the tool folder.' },
        offset: { type: 'number', description: 'Byte offset to start at. Default 0.' },
        maxBytes: { type: 'number', description: 'Most bytes to return (default 131072, max 1048576).' },
      },
      required: ['toolId', 'path'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_install_status',
    description:
      'Reports whether a tool is installed, where (per host app version), which version, whether it is a live link, and whether an update is available. Requires the Tools Hub app to be running.',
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
      'Changes an existing workspace tool in place: copies files from fromPath (files you already wrote on this computer; preferred for anything bigger than a small edit), writes inline files and/or applies find/replace patches, in that order. Validates the result (manifest and payload) and keeps the tool id and version. Files you do not pass stay as they are. .bat/.cmd are written with CRLF and .sh with LF. The tool is snapshotted first, so revert_tool can undo the change. Shared-folder tools cannot be changed this way; the user makes an editable copy with "Edit with AI" in Tools Hub.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        fromPath: FROM_PATH_SCHEMA,
        files: {
          type: 'array',
          description: 'Files to write, replacing existing ones. Paths are relative to the tool folder.',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, content: { type: 'string' } },
            required: ['path', 'content'],
          },
        },
        patches: {
          type: 'array',
          description:
            'Small edits to existing text files, applied after "files". "find" must match exactly once in the file (add surrounding lines to make it unique), otherwise the whole update fails and nothing is written.',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' } },
            required: ['path', 'find', 'replace'],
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
      'Checks a tool against the manifest schema, re-detects its type from the files and checks the payload: an ES3 lint for .jsx (let, arrow functions, template strings, ES5+ library calls ExtendScript lacks), a Python syntax check for .py/.pyp (when Python is installed locally), the Cinema 4D template plugin id, and installers (platformInstaller entries point at existing files of the right type, .bat/.cmd use CRLF and .sh LF, files a script names next to itself exist). Returns errors, warnings and suggested fixes. Pass fix=true to apply safe fixes (fills missing or invalid manifest fields and converts installer line endings).',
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
    name: 'test_tool',
    description:
      'Runs a workspace tool in the host app\'s headless interpreter (Houdini: hython, Blender: blender --background, Cinema 4D: c4dpy) and returns stdout, stderr and any Python errors. If the binary is not found, or the host has no headless mode (After Effects, Photoshop, ...), it says so and nothing runs. The tool\'s code executes on this machine.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        timeoutSeconds: { type: 'number', description: 'Stop the run after this long (default 60, max 300).' },
      },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'revert_tool',
    description:
      'Undoes the last update_tool (or drop-back change) by restoring the newest snapshot of a workspace tool. The current state is snapshotted first, so calling it again swaps back. Up to 5 snapshots are kept per tool. Pass list=true to see the snapshots without changing anything.',
    inputSchema: {
      type: 'object',
      properties: {
        toolId: { type: 'string' },
        list: { type: 'boolean', description: 'Only list the available snapshots.' },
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
    name: 'uninstall_tool',
    description:
      'Removes a tool from every host app it is installed in (the tool files stay in the workspace). The user must approve a confirmation dialog in Tools Hub. Requires the app to be running.',
    inputSchema: {
      type: 'object',
      properties: { toolId: { type: 'string' } },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_tool',
    description:
      'Uninstalls a workspace tool everywhere and moves its workspace folder to the Trash / Recycle Bin. Published copies in a team library are left alone. The user must approve a confirmation dialog in Tools Hub. Only call this when the user asked to delete the tool. Requires the app to be running.',
    inputSchema: {
      type: 'object',
      properties: { toolId: { type: 'string' } },
      required: ['toolId'],
      additionalProperties: false,
    },
  },
  {
    name: 'publish_tool',
    description:
      'Publishes a workspace tool to the team library. The user must approve a confirmation dialog in Tools Hub. Requires the app to be running.',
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

async function hostEntries(deps: McpDeps, only?: string): Promise<{ hosts: Array<Record<string, any>>; issues: Array<{ file: string; errors: string[] }> }> {
  const s = readSettingsFile(deps.userDataDir)
  const overrides = s.hostOverrides ?? {}
  const apps = detectApps(overrides)
  const generic = await detectGenericHosts(overrides)
  const loaded = refreshCustomHosts(s, deps.userDataDir)
  const custom = new Map(loaded.hosts.map((h) => [h.def.id, h]))
  return {
    hosts: listKindHosts().filter((h) => !only || h.id === only).map((h) => ({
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
        : { notes: getHostKnowledge(h.id)?.notes, docs: getHostKnowledge(h.id)?.docs }),
      installed: hostInstalls(h.id, apps, generic).map((a) => ({ name: a.name, path: a.path })),
      kinds: kindsForHost(h.id).map((k) => ({
        key: k.key,
        label: k.label,
        toolType: k.toolType,
        summary: k.summary,
        afterInstall: k.howToTest,
        ...(k.notes ? { notes: k.notes } : {}),
        ...(k.docs ? { docs: k.docs } : {}),
      })),
    })),
    issues: loaded.issues.map((i) => ({ file: i.file, errors: i.errors })),
  }
}

async function getHostHandler(deps: McpDeps, hostId: string): Promise<unknown> {
  const { hosts } = await hostEntries(deps, hostId)
  if (!hosts.length) throw new ToolError(`Unknown host "${hostId}". Call list_hosts for valid ids.`)
  return hosts[0]
}

async function listHostsHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const hostId = str(args, 'hostId', false)
  if (hostId) return getHostHandler(deps, hostId)
  const all = await hostEntries(deps)
  if (args.verbose === true) return all
  return {
    hosts: all.hosts.map((h) => ({
      id: h.id,
      label: h.label,
      kinds: (h.kinds as Array<{ key: string }>).map((k) => k.key),
      installed: (h.installed as unknown[]).length > 0,
      ...(h.custom ? { custom: true } : {}),
    })),
    ...(all.issues.length ? { issues: all.issues } : {}),
    next: 'Call get_host with a host id for its scripting notes, docs and kind details, or get_spec with a kind for a ready-to-copy manifest.',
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

  // A host decides where files get written, so the user approves it in the app before it is saved.
  const checked = validateHostDef(args.host)
  if (!checked.def) throw new ToolError(checked.errors.join('\n'))
  const unsafe = dangerousTargetError(checked.def)
  if (unsafe) throw new ToolError(unsafe)
  await bridgeCall(deps, 'confirm_create_host', { host: checked.def }, 5 * 60_000)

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

  const sources = args.fromPath !== undefined ? fromPathFiles(args.fromPath, s) : []
  const sourceManifest = sourceManifestOf(sources)
  const files = inlineFiles(args)
  for (const f of files) lexicalRel(f.path)
  const manifestArg = args.manifest && typeof args.manifest === 'object' ? (args.manifest as Record<string, unknown>) : undefined
  const starter =
    typeof args.starterFiles === 'boolean' ? args.starterFiles : files.length > 0 || (args.fromPath === undefined && !manifestArg)

  const res = createTool({ stateDir: deps.userDataDir, authorName: authorOf(s) }, s.workspacePath, {
    kindKey,
    name: str(args, 'name'),
    description: str(args, 'description', false),
    id: str(args, 'id', false) || [manifestArg?.id, sourceManifest?.id].find((v): v is string => typeof v === 'string' && !!v.trim()),
    starter,
  })
  if (!res.ok) throw new ToolError(res.error)

  const ignore = loadToolIgnore(res.toolDir)
  const written = new Set<string>()
  const skipped: string[] = []
  const normalized: string[] = []
  const write = (rel: string, data: Buffer): void => {
    if (ignore.ignores(rel, false)) {
      skipped.push(rel)
      return
    }
    const fixed = normalizeLineEndings(rel, data)
    if (fixed !== data) normalized.push(rel)
    const to = safeJoin(res.toolDir, rel)
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, fixed)
    written.add(rel)
  }

  let manifestErrors: string[] = []
  try {
    for (const f of sources) if (f.rel !== MANIFEST_FILE) write(f.rel, readFileSync(f.abs))
    for (const f of files) write(normRel(f.path), Buffer.from(f.content, 'utf-8'))
    if (sourceManifest || manifestArg) {
      const merged = { ...(res.manifest as unknown as Record<string, unknown>), ...(sourceManifest ?? {}), ...(manifestArg ?? {}) }
      merged.id = res.manifest.id
      for (const k of ['publishedAt', 'publishedBy']) delete merged[k]
      writeRawManifest(res.toolDir, merged)
      manifestErrors = validateManifest(merged)
    }
  } catch (err) {
    rmSync(res.toolDir, { recursive: true, force: true })
    throw err instanceof ToolError ? err : new ToolError(`Could not write the tool, so nothing was created: ${(err as Error).message}`)
  }

  signalRescan(deps.userDataDir)
  return {
    toolId: res.manifest.id,
    toolDir: res.toolDir,
    files: [...new Set([...res.files, ...written])],
    ...(sources.length ? { copiedFromPath: sources.filter((f) => f.rel !== MANIFEST_FILE && written.has(f.rel)).length } : {}),
    ...(normalized.length ? { normalizedLineEndings: normalized } : {}),
    ...(skipped.length ? { skippedPaths: skipped } : {}),
    howToTest: res.howToTest,
    binary: res.binary,
    manifestErrors,
    next: 'Call validate_tool, then dev_install so the tool is ready to test in the host app (workspace tools are live-linked). Publishing is the user\'s decision.',
  }
}

const normRel = (p: string): string => p.replace(/\\/g, '/').replace(/^\.?\/+/, '')

/** Rejects paths that would leave the tool folder, before anything is written. */
function lexicalRel(p: string): string {
  const rel = normRel(p)
  if (!rel || /^[a-zA-Z]:/.test(rel) || rel.split('/').some((seg) => seg === '..')) throw new ToolError(`Path "${p}" is outside the tool folder.`)
  return rel
}

function inlineFiles(args: Record<string, unknown>): Array<{ path: string; content: string }> {
  const files = Array.isArray(args.files) ? (args.files as Array<{ path?: unknown; content?: unknown }>) : []
  return files.map((f) => {
    if (typeof f.path !== 'string' || typeof f.content !== 'string') throw new ToolError('Each file needs string "path" and "content".')
    if (normRel(f.path) === MANIFEST_FILE) throw new ToolError('Use the "manifest" argument to change manifest fields.')
    return { path: f.path, content: f.content }
  })
}

function fromPathFiles(arg: unknown, s: Partial<HubSettings>): SourceFile[] {
  try {
    return collectFromPath(arg, { protect: [s.workspacePath ?? '', ...(s.sources ?? []).map((src) => (src.type === 'folder' ? (src.path ?? '') : ''))] })
  } catch (err) {
    throw new ToolError(err instanceof FromPathError ? err.message : `Could not read "fromPath": ${(err as Error).message}`)
  }
}

/** The tool.manifest.json found in fromPath, parsed, or undefined. */
function sourceManifestOf(sources: SourceFile[]): Record<string, unknown> | undefined {
  const f = sources.find((x) => x.rel === MANIFEST_FILE)
  if (!f) return undefined
  try {
    const parsed = JSON.parse(readFileSync(f.abs, 'utf-8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    /* reported below */
  }
  throw new ToolError(`${f.abs} is not a valid JSON object.`)
}

const GET_TOOL_MAX_FILE_BYTES = 128 * 1024

/** Matches a tool-relative path against exact paths, "folder/" prefixes and * / ** patterns. */
function pathMatcher(patterns: string[]): (rel: string) => boolean {
  const tests = patterns.map((raw) => {
    const p = raw.replace(/\\/g, '/').replace(/^\.?\/+/, '')
    if (p.endsWith('/')) return (rel: string) => rel.startsWith(p)
    if (!/[*?]/.test(p)) return (rel: string) => rel === p
    const re = new RegExp(
      '^' +
        p
          .replace(/[.+^${}()|[\]\\]/g, '\\$&')
          .replace(/\*\*\//g, '\u0001')
          .replace(/\*\*/g, '\u0002')
          .replace(/\*/g, '[^/]*')
          .replace(/\?/g, '[^/]')
          .replace(/\u0001/g, '(?:.*/)?')
          .replace(/\u0002/g, '.*') +
        '$'
    )
    return (rel: string) => re.test(rel)
  })
  return (rel) => tests.some((t) => t(rel))
}

const READ_FILE_DEFAULT_BYTES = 128 * 1024
const READ_FILE_MAX_BYTES = 1024 * 1024

async function readFileHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const id = str(args, 'toolId')
  const tool = (await listLocalTools(readSettingsFile(deps.userDataDir))).find((t) => t.manifest.id === id)
  if (!tool) throw new ToolError(`No tool with id "${id}" found in the workspace or folder sources. Call list_tools.`)

  const rel = str(args, 'path').replace(/\\/g, '/').replace(/^\.?\/+/, '')
  const abs = resolveInsideToolDir(tool.dir, rel)
  if (!abs) throw new ToolError(`Path "${rel}" is outside the tool folder.`)
  if (rel !== '.hubignore' && loadToolIgnore(tool.dir).ignores(rel, false)) {
    throw new ToolError(`"${rel}" is one of the files the hub never stores (secrets, build output, editor folders), so it cannot be read.`)
  }
  let size: number
  try {
    const st = statSync(abs)
    if (!st.isFile()) throw new ToolError(`"${rel}" is not a file.`)
    size = st.size
  } catch (err) {
    if (err instanceof ToolError) throw err
    throw new ToolError(`No file "${rel}" in tool "${id}". Call get_tool to see its paths.`)
  }

  const offset = Math.min(Math.max(Math.floor(Number(args.offset) || 0), 0), size)
  const want = Math.min(Math.max(Math.floor(Number(args.maxBytes) || READ_FILE_DEFAULT_BYTES), 1), READ_FILE_MAX_BYTES)
  const length = Math.min(want, size - offset)
  const buf = Buffer.alloc(length)
  const fd = openSync(abs, 'r')
  try {
    readSync(fd, buf, 0, length, offset)
  } finally {
    closeSync(fd)
  }
  if (buf.includes(0)) return { toolId: id, path: rel, size, binary: true, note: 'Binary file; contents not shown.' }
  return { toolId: id, path: rel, size, offset, bytes: length, truncated: offset + length < size, content: buf.toString('utf-8') }
}

const NOT_RUNNING_HINT = 'unknown (Tools Hub is not running)'

/** Install state of every tool from the running app, or null when it is not reachable. */
async function fetchInstallStates(deps: McpDeps): Promise<Map<string, Record<string, unknown>> | null> {
  try {
    const res = await deps.bridge.call('get_install_status', {}, 15_000)
    if (!Array.isArray(res)) return null
    return new Map(res.filter((r) => r && typeof r.toolId === 'string').map((r) => [r.toolId as string, r as Record<string, unknown>]))
  } catch {
    return null
  }
}

async function listToolsHandler(deps: McpDeps, args: Record<string, unknown> = {}): Promise<unknown> {
  const host = str(args, 'host', false)
  const kindKey = str(args, 'kind', false)
  const locRaw = str(args, 'location', false)
  const location = locRaw === 'shared' ? 'folder' : locRaw
  if (location && location !== 'workspace' && location !== 'folder') throw new ToolError('"location" must be "workspace" or "folder".')
  const query = str(args, 'query', false).toLowerCase()

  const all = (await listLocalTools(readSettingsFile(deps.userDataDir))).map((t) => {
    const kind = kindForManifest(t.manifest)
    return { t, kind: kind?.key ?? null, host: kind?.hostId ?? t.manifest.host ?? t.manifest.category }
  })
  const matches = (x: (typeof all)[number]): boolean =>
    (!host || x.host === host) &&
    (!kindKey || x.kind === kindKey) &&
    (!query || [x.t.manifest.id, x.t.manifest.name, x.t.manifest.description].some((v) => typeof v === 'string' && v.toLowerCase().includes(query)))
  const picked = all.filter(matches)
  const states = picked.length ? await fetchInstallStates(deps) : null

  if (args.verbose === true) {
    return picked.filter((x) => !location || x.t.source === location).map(({ t }) => verboseToolRow(t, states))
  }

  const byId = new Map<string, Array<(typeof picked)[number]>>()
  for (const x of picked) byId.set(x.t.manifest.id, [...(byId.get(x.t.manifest.id) ?? []), x])
  const rows: Array<Record<string, unknown>> = []
  for (const copies of byId.values()) {
    const ws = copies.find((c) => c.t.source === 'workspace')
    const shared = copies.find((c) => c.t.source === 'folder')
    if (location === 'workspace' && !ws) continue
    if (location === 'folder' && !shared) continue
    const main = ws ?? shared!
    const status = states?.get(main.t.manifest.id)
    rows.push({
      id: main.t.manifest.id,
      name: main.t.manifest.name,
      version: main.t.manifest.version,
      kind: main.kind,
      location: main.t.source,
      ...(ws && shared ? { inSharedFolder: true } : {}),
      ...(ws && shared && shared.t.manifest.version !== ws.t.manifest.version ? { sharedVersion: shared.t.manifest.version } : {}),
      ...(states ? { installState: (status?.state as string | undefined) ?? 'not_installed' } : {}),
      ...(status?.updateAvailable === true ? { updateAvailable: true } : {}),
    })
  }
  return rows
}

function verboseToolRow(t: LocalTool, states: Map<string, Record<string, unknown>> | null): Record<string, unknown> {
  const kind = kindForManifest(t.manifest)
  const status = states?.get(t.manifest.id)
  return {
    id: t.manifest.id,
    name: t.manifest.name,
    version: t.manifest.version,
    toolType: t.manifest.toolType,
    host: kind?.hostId ?? t.manifest.host ?? t.manifest.category,
    kind: kind?.key ?? null,
    location: t.source,
    dir: t.dir,
    installState: states ? ((status?.state as string | undefined) ?? 'not_installed') : NOT_RUNNING_HINT,
    ...(status
      ? {
          installedVersion: status.installedVersion,
          updateAvailable: status.updateAvailable === true,
          linked: status.linked === true,
        }
      : {}),
  }
}

async function getInstallStatusHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const id = str(args, 'toolId')
  const res = await bridgeCall(deps, 'get_install_status', { toolId: id })
  const status = Array.isArray(res) ? res[0] : res
  if (!status) throw new ToolError(`Tools Hub returned no status for "${id}".`)
  return status
}

async function getToolHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const id = str(args, 'toolId')
  const tool = (await listLocalTools(readSettingsFile(deps.userDataDir))).find((t) => t.manifest.id === id)
  if (!tool) throw new ToolError(`No tool with id "${id}" found in the workspace or folder sources. Call list_tools.`)

  const patterns = Array.isArray(args.paths) ? args.paths : undefined
  if (patterns && patterns.some((p) => typeof p !== 'string' || !p.trim())) throw new ToolError('"paths" must be an array of non-empty strings.')
  const matches = patterns ? pathMatcher(patterns as string[]) : null
  const listOnly = args.listOnly === true
  const hashOf = (rel: string): string | null => sha256File(join(tool.dir, ...rel.split('/')))
  const next = tool.source === 'workspace' ? 'Change it with update_tool, then validate_tool.' : 'This is a shared-folder tool. Ask the user to use "Edit with AI" in Tools Hub to make an editable copy first.'

  if (listOnly) {
    const paths = listToolFiles(tool.dir)
    const shown = matches ? paths.filter(matches) : paths
    return {
      toolId: id,
      location: tool.source,
      dir: tool.dir,
      manifest: readRawManifest(tool.dir),
      files: shown.map((path) => {
        let size = 0
        try {
          size = statSync(join(tool.dir, ...path.split('/'))).size
        } catch {
          /* listed but gone */
        }
        return { path, size, sha256: hashOf(path) }
      }),
      next,
    }
  }

  const all = readEditFiles(tool.dir, GET_TOOL_MAX_FILE_BYTES)
  const shown = matches ? all.filter((f) => matches(f.path)) : all
  return {
    toolId: id,
    location: tool.source,
    dir: tool.dir,
    manifest: readRawManifest(tool.dir),
    ...(matches ? { allPaths: all.map((f) => f.path), matched: shown.length } : {}),
    files: shown.map((f) =>
      f.text === undefined
        ? { path: f.path, size: f.size, sha256: hashOf(f.path), note: 'binary or too large to show (use read_file for part of it)' }
        : { path: f.path, size: f.size, sha256: hashOf(f.path), content: f.text }
    ),
    next,
  }
}

async function verifyFilesHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  const id = str(args, 'toolId')
  const tools = (await listLocalTools(s)).filter((t) => t.manifest.id === id)
  const tool = tools.find((t) => t.source === 'workspace') ?? tools[0]
  if (!tool) throw new ToolError(`No tool with id "${id}" found in the workspace or folder sources. Call list_tools.`)

  const expected = new Map<string, string>()
  const fromPath = args.fromPath !== undefined
  if (fromPath) {
    for (const f of fromPathFiles(args.fromPath, s)) {
      if (f.rel === MANIFEST_FILE) continue
      const h = sha256File(f.abs)
      if (h) expected.set(f.rel, h)
    }
  }
  if (args.files !== undefined) {
    if (!args.files || typeof args.files !== 'object' || Array.isArray(args.files)) throw new ToolError('"files" must be an object of { "<path>": "<sha256>" }.')
    for (const [p, h] of Object.entries(args.files as Record<string, unknown>)) {
      if (typeof h !== 'string' || !/^[0-9a-fA-F]{64}$/.test(h.trim())) throw new ToolError(`"${p}": expected a 64-character hex sha256.`)
      expected.set(normRel(p), h)
    }
  }
  if (expected.size === 0) throw new ToolError('Pass "files" ({ path: sha256 }) or "fromPath" to compare against.')
  return { toolId: id, location: tool.source, ...verifyToolFiles(tool.dir, expected, { reportExtra: fromPath }) }
}

function canWrite(dir: string): boolean {
  const probe = join(dir, `.hub-write-test-${process.pid}-${Date.now()}`)
  try {
    writeFileSync(probe, '')
    rmSync(probe, { force: true })
    return true
  } catch {
    return false
  }
}

// ─── Bring existing tools ────────────────────────────────────────────────────

type ImportMode = 'package' | 'split'

function modeArg(args: Record<string, unknown>): ImportMode {
  const m = str(args, 'mode', false)
  if (m && m !== 'package' && m !== 'split') throw new ToolError('"mode" must be "package" or "split".')
  return m === 'split' ? 'split' : 'package'
}

function absolutePath(p: unknown, label: string): string {
  if (typeof p !== 'string' || !p.trim()) throw new ToolError(`${label} must be a non-empty string.`)
  if (!isAbsolute(p)) throw new ToolError(`${label} must be an absolute path ("${p}").`)
  if (!existsSync(p)) throw new ToolError(`${label} does not exist: ${p}`)
  return p
}

async function scanFolderHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  const path = absolutePath(args.path, '"path"')
  const kind = str(args, 'kind', false)
  if (kind && !getKind(kind)) throw new ToolError(`Unknown kind "${kind}". Call list_hosts for valid keys.`)
  const existingIds = new Set((await listLocalTools(s)).map((t) => t.manifest.id))
  const res = analyzeImports([path], { author: authorOf(s), existingIds }, kind || undefined, modeArg(args))
  if (!res.ok) throw new ToolError(res.details?.length ? `${res.error} ${res.details.join('; ')}` : res.error)
  return {
    path,
    items: res.items.map((it) => ({
      path: it.path,
      name: it.draft.manifest.name,
      kind: it.draft.kindKey ?? null,
      confidence: it.draft.confidence,
      reasons: it.draft.reasons,
      files: it.fileCount,
      ...(it.alreadyManaged ? { alreadyManaged: true } : {}),
      ...(it.isZip ? { zip: true } : {}),
      ...(!it.draft.kindKey ? { needsKind: true } : {}),
      ...(it.split
        ? { mode: it.mode ?? 'package', split: it.split.map((x) => ({ path: x.path, name: x.draft.manifest.name, kind: x.draft.kindKey ?? null })) }
        : {}),
    })),
    next: 'Call import_tools with the paths you want. Items with needsKind need a kindKey. A folder with "split" becomes one package tool unless you pass mode "split".',
  }
}

async function importToolsHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  if (!s.workspacePath) throw new ToolError('No workspace folder is set. Ask the user to choose one in Tools Hub (Settings).')
  const raw = args.paths
  if (!Array.isArray(raw) || raw.length === 0) throw new ToolError('"paths" must be a non-empty array of absolute paths.')
  if (raw.length > 50) throw new ToolError('Pass at most 50 paths per call.')
  const paths = raw.map((p, i) => absolutePath(p, `"paths[${i}]"`))
  const placement = str(args, 'placement', false) || 'copy'
  if (placement !== 'copy' && placement !== 'in-place') throw new ToolError('"placement" must be "copy" or "in-place".')
  const mode = modeArg(args)
  const kindKey = str(args, 'kindKey', false) || undefined
  if (kindKey && !getKind(kindKey)) throw new ToolError(`Unknown kindKey "${kindKey}". Call list_hosts for valid keys.`)

  const ctx = { stateDir: deps.userDataDir, authorName: authorOf(s) }
  const ids = new Set((await listLocalTools(s)).map((t) => t.manifest.id))
  const roots = [s.workspacePath, ...(s.sources ?? []).filter((x) => x.type === 'folder' && x.enabled && x.path).map((x) => x.path as string)]
  const added: Array<{ toolId: string; name: string; toolDir: string }> = []
  const skipped: Array<{ path: string; reason: string }> = []
  const errors: Array<{ path: string; error: string }> = []
  const SKIP_CODES = new Set(['duplicate_id', 'already_there', 'has_manifest'])
  const note = (path: string, r: { code: string; error: string }): void => {
    if (SKIP_CODES.has(r.code)) skipped.push({ path, reason: r.error })
    else errors.push({ path, error: r.error })
  }
  const keep = (list: Array<{ toolDir: string; manifest: ToolManifest }>): void => {
    // Imports are library-only: mark them seen before the hub rescans so it does not auto-install them.
    markSeen(deps.userDataDir, s.workspacePath as string, list.map((t) => t.manifest.id))
    for (const t of list) {
      ids.add(t.manifest.id)
      added.push({ toolId: t.manifest.id, name: t.manifest.name, toolDir: t.toolDir })
    }
  }

  for (const path of paths) {
    if (placement === 'copy') {
      const r = importPathMany(ctx, { path, targetDir: s.workspacePath, kindKey, mode, existingIds: ids })
      if (r.ok) {
        keep(r.tools)
        for (const f of r.failures) errors.push({ path: f.path, error: f.error })
      } else note(path, r)
      continue
    }
    const root = roots.find((dir) => resolve(dir) === resolve(path) || relative(dir, path) !== '' && !relative(dir, path).startsWith('..') && !isAbsolute(relative(dir, path)))
    if (!root) {
      errors.push({ path, error: 'in-place only works inside the workspace or a team library already added in Tools Hub. Use placement "copy", or ask the user to add the folder in Tools Hub first.' })
      continue
    }
    // A grouping folder (Studio/App/Tool) expands into one item per tool inside it.
    const analysis = analyzeImports([path], { author: ctx.authorName, existingIds: ids }, kindKey, mode)
    if (!analysis.ok) {
      note(path, analysis)
      continue
    }
    for (const it of analysis.items) {
      if (mode === 'split' && it.split && it.split.length >= 2) {
        const r = splitInPlace(ctx, { path: it.path, kindKey, existingIds: ids })
        if (r.ok) {
          keep(r.tools)
          for (const f of r.failures) errors.push({ path: f.path, error: f.error })
        } else note(it.path, r)
      } else {
        const r = generateInPlace(ctx, { path: it.path, kindKey, existingIds: ids, packageAll: true, sourceRoot: root })
        if (r.ok) keep([r])
        else note(it.path, r)
      }
    }
  }

  if (added.length > 0) signalRescan(deps.userDataDir)
  return {
    added,
    skipped,
    errors,
    next: added.length
      ? 'Nothing is installed yet. Call validate_tool on each new tool. If a script of the same name already sits in the host app, tell the user: dev_install replaces that copy with a live link.'
      : 'Nothing was added. Check "skipped" and "errors".',
  }
}

function getWorkspaceHandler(deps: McpDeps): unknown {
  const s = readSettingsFile(deps.userDataDir)
  const ws = s.workspacePath
  const sharedFolders = (s.sources ?? []).filter((src) => src.type === 'folder' && src.path).map((src) => ({ path: src.path, enabled: !!src.enabled }))
  if (!ws) {
    return {
      workspacePath: null,
      sharedFolders,
      howToGetAccess: 'No workspace folder is set, so tools cannot be created. Ask the user to choose one in Tools Hub (Settings).',
    }
  }
  const exists = isDirectory(ws)
  const hubCanWrite = exists && canWrite(ws)
  return {
    workspacePath: ws,
    exists,
    hubCanWrite,
    sharedFolders,
    draftsFolder: join(ws, '_drafts'),
    fileHandoff: hubCanWrite
      ? `Tools Hub reads and writes this folder itself. Whether your own file tools can write here depends on your client, not on Tools Hub: try writing a file. If you can write anywhere Tools Hub can read (this workspace, a "_" folder inside it such as ${join(ws, '_drafts')} which the hub never lists as a tool, or your own project folder), write the tool files there and pass that folder as fromPath to create_tool / update_tool, then check with verify_files. If you cannot write files at all, send contents inline with "files" and "patches".`
      : exists
        ? 'Tools Hub cannot write to the workspace folder (read-only or permission denied). Ask the user to fix its permissions or choose another folder in Tools Hub (Settings).'
        : 'The workspace folder does not exist (a disconnected drive?). Ask the user to reconnect it or choose another folder in Tools Hub (Settings).',
    howToGetAccess:
      'To give your file tools access, the user adds the workspace folder to your client (open it as a project/workspace folder, or add it to the allowed directories of a filesystem MCP server).',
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

  const contents = new Map<string, Buffer>()
  const sources = args.fromPath !== undefined ? fromPathFiles(args.fromPath, s) : []
  const sourceManifest = sourceManifestOf(sources)
  for (const f of sources) {
    if (f.rel === MANIFEST_FILE) continue
    try {
      contents.set(f.rel, readFileSync(f.abs))
    } catch (err) {
      throw new ToolError(`Could not read ${f.abs}: ${(err as Error).message}`)
    }
  }
  for (const f of inlineFiles(args)) contents.set(normRel(f.path), Buffer.from(f.content, 'utf-8'))

  const patches = Array.isArray(args.patches) ? (args.patches as Array<{ path?: unknown; find?: unknown; replace?: unknown }>) : []
  patches.forEach((p, i) => {
    const label = `Patch ${i + 1}${typeof p.path === 'string' ? ` (${p.path})` : ''}`
    if (typeof p.path !== 'string' || typeof p.find !== 'string' || typeof p.replace !== 'string') {
      throw new ToolError(`${label}: each patch needs string "path", "find" and "replace".`)
    }
    if (normRel(p.path) === MANIFEST_FILE) throw new ToolError(`${label}: use the "manifest" argument to change manifest fields.`)
    // Patches see earlier fromPath files, files and patches in this call, so several can build on each other.
    const key = normRel(p.path)
    let data = contents.get(key)
    if (data === undefined) {
      const abs = resolveInsideToolDir(tool.dir, key)
      if (!abs) throw new ToolError(`${label}: path is outside the tool folder.`)
      try {
        data = readFileSync(abs)
      } catch {
        throw new ToolError(`${label}: no file "${p.path}" in the tool. Use "files" to create a new file.`)
      }
    }
    if (data.includes(0)) throw new ToolError(`${label}: "${p.path}" is a binary file and cannot be patched.`)
    contents.set(key, Buffer.from(applyPatch(data.toString('utf-8'), p.find, p.replace, label), 'utf-8'))
  })

  const normalized: string[] = []
  const incoming: IncomingFile[] = [...contents].map(([rel, data]) => {
    const fixed = normalizeLineEndings(rel, data)
    if (fixed !== data) normalized.push(rel)
    return { rel, read: () => fixed }
  })
  const manifestArg = args.manifest && typeof args.manifest === 'object' ? (args.manifest as Record<string, unknown>) : undefined
  if (sourceManifest || manifestArg) {
    const merged = { ...(readRawManifest(tool.dir) ?? {}), ...(sourceManifest ?? {}), ...(manifestArg ?? {}) }
    incoming.push({ rel: MANIFEST_FILE, read: () => Buffer.from(JSON.stringify(merged)) })
  }
  if (incoming.length === 0) throw new ToolError('Nothing to update. Pass "fromPath", "files", "patches" and/or "manifest".')

  const plan = planToolUpdate(tool.dir, incoming)
  if (!plan.ok) throw new ToolError(plan.details?.length ? `${plan.error} ${plan.details.join('; ')}` : plan.error)

  let changed = 0
  let snapshot: { id: string; createdAt: string } | undefined
  if (plan.writes.length > 0) {
    // Snapshot first so revert_tool can undo this change; if that fails, change nothing.
    try {
      const s = snapshotTool(id, tool.dir, deps.userDataDir)
      snapshot = { id: s.id, createdAt: s.createdAt }
    } catch (err) {
      throw new ToolError(`Could not snapshot the tool before changing it, so nothing was changed: ${(err as Error).message}`)
    }
    const applied = applyToolUpdate(tool.dir, plan.writes)
    if (!applied.ok) throw new ToolError(applied.details?.length ? `${applied.error} ${applied.details.join('; ')}` : applied.error)
    changed = applied.changed
    signalRescan(deps.userDataDir)
  }

  const report = validateToolDir(tool.dir)
  const manifest = readRawManifest(tool.dir)
  const payload = validatePayload(tool.dir, manifest)
  const errors = [...report.errors, ...payload.errors]
  return {
    toolId: id,
    changed,
    unchanged: plan.unchanged,
    skippedPaths: plan.skipped,
    ...(normalized.length ? { normalizedLineEndings: normalized } : {}),
    version: manifest?.version,
    valid: errors.length === 0,
    errors,
    warnings: [...report.warnings, ...payload.warnings],
    ...(snapshot ? { snapshot, undo: 'Call revert_tool to undo this change.' } : {}),
    next: 'Call validate_tool if there are errors. Workspace tools installed as a live link show the change straight away; otherwise call dev_install to reinstall. Do not publish unless the user asks.',
  }
}

function countOccurrences(text: string, needle: string): number {
  let n = 0
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) n++
  return n
}

/** Replace the one place `find` occurs. Line endings are matched leniently (agents write \n, Windows files often use \r\n). */
function applyPatch(text: string, find: string, replace: string, label: string): string {
  if (!find) throw new ToolError(`${label}: "find" is empty.`)
  let needle = find
  let withText = replace
  let n = countOccurrences(text, needle)
  if (n === 0 && text.includes('\r\n') && !find.includes('\r\n')) {
    needle = find.replace(/\n/g, '\r\n')
    withText = replace.replace(/\r?\n/g, '\r\n')
    n = countOccurrences(text, needle)
  }
  if (n === 0) throw new ToolError(`${label}: the "find" text was not found. Copy it exactly from the file (get_tool or read_file), including whitespace.`)
  if (n > 1) throw new ToolError(`${label}: the "find" text matches ${n} places. Add surrounding lines so it matches exactly once.`)
  const at = text.indexOf(needle)
  return text.slice(0, at) + withText + text.slice(at + needle.length)
}

async function revertToolHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const id = str(args, 'toolId')
  const tool = (await listLocalTools(readSettingsFile(deps.userDataDir))).find((t) => t.manifest.id === id && t.source === 'workspace')
  if (!tool) throw new ToolError(`No workspace tool with id "${id}". Only workspace tools have snapshots. Call list_tools.`)

  const snapshots = listSnapshots(id, deps.userDataDir).map((s) => ({ id: s.id, createdAt: s.createdAt, files: s.fileCount }))
  if (args.list === true) return { toolId: id, snapshots }

  const res = revertTool(id, tool.dir, deps.userDataDir)
  if (!res.ok) throw new ToolError(res.error)
  signalRescan(deps.userDataDir)
  const report = validateToolDir(tool.dir)
  const payload = validatePayload(tool.dir, readRawManifest(tool.dir))
  return {
    toolId: id,
    restoredFrom: { id: res.restoredFrom.id, createdAt: res.restoredFrom.createdAt },
    previousStateSnapshot: res.previous.id,
    filesRestored: res.written,
    filesRemoved: res.removed,
    valid: report.errors.length + payload.errors.length === 0,
    errors: [...report.errors, ...payload.errors],
    warnings: [...report.warnings, ...payload.warnings],
    next: 'Call revert_tool again to undo this revert.',
  }
}

async function testToolHandler(deps: McpDeps, args: Record<string, unknown>): Promise<unknown> {
  const s = readSettingsFile(deps.userDataDir)
  const id = str(args, 'toolId')
  const tool = (await listLocalTools(s)).find((t) => t.manifest.id === id && t.source === 'workspace')
  if (!tool) throw new ToolError(`No workspace tool with id "${id}". test_tool only runs workspace tools. Call list_tools.`)

  const manifest = readRawManifest(tool.dir) ?? {}
  const target = headlessTargetFor(manifest)
  let installs: AppVersion[] = []
  if (target) {
    const overrides = s.hostOverrides ?? {}
    installs = hostInstalls(target.host, detectApps(overrides), await detectGenericHosts(overrides)).sort((a, b) =>
      b.year.localeCompare(a.year, undefined, { numeric: true })
    )
  }
  const seconds = Number(args.timeoutSeconds)
  return { toolId: id, ...(await runHeadlessTest({ toolId: id, toolDir: tool.dir, manifest, installs, timeoutMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined })) }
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
  let manifestFixed = false
  if (raw && report.errors.length) {
    const fix = repairManifest(raw, inferred, invalidKeysFromErrors(report.errors))
    suggestedFixes = fix.changed
    if (args.fix === true && fix.changed.length) {
      writeRawManifest(tool.dir, fix.manifest)
      applied = fix.changed
      manifestFixed = true
    }
  }

  const lineEndingFixes = files
    .filter((rel) => lineEndingFor(rel))
    .map((rel) => {
      const abs = join(tool.dir, ...rel.split('/'))
      try {
        const data = readFileSync(abs)
        const fixed = normalizeLineEndings(rel, data)
        return fixed === data ? null : { rel, abs, fixed }
      } catch {
        return null
      }
    })
    .filter((f): f is { rel: string; abs: string; fixed: Buffer } => f !== null)
  const lineEndingLabel = (rel: string): string => `${rel}: line endings -> ${lineEndingFor(rel) === 'crlf' ? 'CRLF' : 'LF'}`
  suggestedFixes = [...suggestedFixes, ...lineEndingFixes.map((f) => lineEndingLabel(f.rel))]
  if (args.fix === true && lineEndingFixes.length && tool.source === 'workspace') {
    for (const f of lineEndingFixes) writeFileSync(f.abs, f.fixed)
    applied = [...applied, ...lineEndingFixes.map((f) => lineEndingLabel(f.rel))]
  }
  if (applied.length) signalRescan(deps.userDataDir)

  const after = manifestFixed ? validateToolDir(tool.dir) : report
  const payload = validatePayload(tool.dir, manifestFixed ? readRawManifest(tool.dir) : raw)
  const errors = [...after.errors, ...payload.errors]
  return {
    toolId: id,
    valid: errors.length === 0,
    errors,
    warnings: [...warnings, ...payload.warnings],
    payloadChecks: payload.checks,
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
      case 'get_workspace':
        return textResult(getWorkspaceHandler(deps))
      case 'get_spec': {
        const kind = str(args, 'kind', false)
        if (!kind) return textResult(buildSpecMarkdown())
        const recipe = buildKindRecipe(kind)
        if (!recipe) throw new ToolError(`Unknown kind "${kind}". Valid kinds: ${allKinds().map((k) => k.key).join(', ')}.`)
        return textResult(recipe)
      }
      case 'list_hosts':
        return textResult(await listHostsHandler(deps, args))
      case 'get_host':
        return textResult(await getHostHandler(deps, str(args, 'hostId')))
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
      case 'list_tools':
        return textResult(await listToolsHandler(deps, args))
      case 'scan_folder':
        return textResult(await scanFolderHandler(deps, args))
      case 'import_tools':
        return textResult(await importToolsHandler(deps, args))
      case 'verify_files':
        return textResult(await verifyFilesHandler(deps, args))
      case 'create_tool':
        return textResult(await createToolHandler(deps, args))
      case 'get_tool':
        return textResult(await getToolHandler(deps, args))
      case 'read_file':
        return textResult(await readFileHandler(deps, args))
      case 'get_install_status':
        return textResult(await getInstallStatusHandler(deps, args))
      case 'update_tool':
        return textResult(await updateToolHandler(deps, args))
      case 'validate_tool':
        return textResult(await validateToolHandler(deps, args))
      case 'test_tool':
        return textResult(await testToolHandler(deps, args))
      case 'revert_tool':
        return textResult(await revertToolHandler(deps, args))
      case 'dev_install':
        return textResult(await bridgeCall(deps, 'dev_install', { toolId: str(args, 'toolId'), appPath: str(args, 'appPath', false) || undefined }, 5 * 60_000))
      case 'uninstall_tool':
        return textResult(await bridgeCall(deps, 'uninstall_tool', { toolId: str(args, 'toolId') }, 5 * 60_000))
      case 'delete_tool':
        return textResult(await bridgeCall(deps, 'delete_tool', { toolId: str(args, 'toolId') }, 5 * 60_000))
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

const WORKSPACE_AWARE_TOOLS = new Set(['get_workspace', 'create_tool', 'update_tool'])

function workspaceNote(deps: McpDeps): string {
  const ws = readSettingsFile(deps.userDataDir).workspacePath
  return ws
    ? ` Workspace folder: ${ws}. If your file tools can write there (or anywhere Tools Hub can read), write files with them and pass fromPath instead of contents.`
    : ' No workspace folder is set yet; the user chooses one in Tools Hub (Settings).'
}

/** MCP_TOOLS with this machine's workspace path added to the descriptions that need it. */
export function toolDefinitions(deps: McpDeps): Array<(typeof MCP_TOOLS)[number]> {
  const note = workspaceNote(deps)
  return MCP_TOOLS.map((t) => (WORKSPACE_AWARE_TOOLS.has(t.name) ? { ...t, description: t.description + note } : t)) as Array<(typeof MCP_TOOLS)[number]>
}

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
          'Create tools for creative apps in the Tools Hub workspace. Call list_hosts (brief), then get_host and get_spec with the kind for the notes and a ready-to-copy manifest, then create_tool, then validate_tool. If you can write files, write the tool with your own file tools and pass the folder as fromPath to create_tool / update_tool instead of sending contents; check the copy with verify_files. If the host app is not listed (any software with a tools/plugins/skills folder), look it up with find_app and check_paths, then add it with create_host. Follow the afterInstall of each kind when telling the user how to try a tool. To change an existing tool call get_tool (listOnly=true for paths and hashes, or read_file for one file), then update_tool with fromPath, files or small find/replace patches (never create a copy); it snapshots first, so revert_tool undoes a bad change. validate_tool also lints the payload (ES3 for .jsx, Python syntax, installer scripts); test_tool runs Houdini, Blender and Cinema 4D tools headless. To bring in tools the user already has, call scan_folder (read-only) and then import_tools (copies into the workspace by default; nothing is installed). get_install_status tells whether a tool is installed. Use publish_tool only when the user asks to share. uninstall_tool and delete_tool remove a tool (the user confirms in the app): only call them when the user asked.' +
          workspaceNote(deps),
      })
    }
    case 'ping':
      return ok({})
    case 'tools/list':
      return ok({ tools: toolDefinitions(deps) })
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
/**
 * ai-spec.ts — the ONE place that describes the tool format to AI assistants.
 *
 * Everything an AI reads is generated from here so it never drifts from what
 * the hub accepts: workspace `AGENTS.md`/`CLAUDE.md`, the Cursor/Claude skill,
 * the "Copy AI prompt" button, the MCP server instructions and
 * `docs/AI-TOOL-SPEC.md` (see scripts/build-ai-docs.ts).
 *
 * Pure (no node/electron imports) so the renderer can use it too.
 */
import { allKinds, buildManifestForKind, buildStarterFiles, getHostKnowledge, getKind, kindsForHost, listKindHosts, type ToolKind } from './tool-kinds'
import { HubConfig } from './hub.config'

const PLACEHOLDER = {
  id: 'example-tool',
  name: 'Example Tool',
  description: 'One sentence describing what the tool does.',
  author: 'Your Name',
}

/** Markdown table of every supported kind (built-in plus custom hosts). */
export function buildKindTable(kinds: ToolKind[] = allKinds()): string {
  const rows = kinds.map((k) => {
    const extra = Object.entries(k.manifest)
      .map(([key, v]) => `${key}: ${JSON.stringify(v)}`)
      .join(', ')
    const file = k.fileName ? `fileName \`${k.fileName}\`` : 'folder'
    const det = `${k.detection.method}${k.detection.relativePath ? ` \`${k.detection.relativePath}\`` : ''}`
    return `| \`${k.key}\` | ${k.hostLabel} | \`${k.toolType}\` | ${extra || '-'} | ${file} | ${det} |`
  })
  return [
    '| Kind | Host app | toolType | Extra manifest fields | Payload | installDetection |',
    '|---|---|---|---|---|---|',
    ...rows,
  ].join('\n')
}

/**
 * Scripting notes, gotchas and documentation links for built-in hosts, so an agent knows the language
 * and API before writing a tool. Limited to `hostIds` when given.
 */
export function buildHostNotes(hostIds?: string[], heading = '## Host notes'): string {
  const hosts = listKindHosts().filter((h) => !hostIds || hostIds.includes(h.id))
  const blocks: string[] = []
  for (const h of hosts) {
    const knowledge = getHostKnowledge(h.id)
    if (!knowledge) continue
    const lines = [`### ${h.label}`, '', knowledge.notes]
    const kindNotes = kindsForHost(h.id).filter((k) => k.notes)
    if (kindNotes.length) lines.push('', ...kindNotes.map((k) => `- \`${k.key}\`: ${k.notes}`))
    const docs = [...new Set([...knowledge.docs, ...kindsForHost(h.id).flatMap((k) => k.docs ?? [])])]
    if (docs.length) lines.push('', `Docs: ${docs.join(', ')}`)
    blocks.push(lines.join('\n'))
  }
  return blocks.length ? `${heading}\n\n${blocks.join('\n\n')}` : ''
}

const MANIFEST_RULES = `## Manifest rules (\`tool.manifest.json\`)

Required fields: \`id\`, \`name\`, \`description\`, \`category\`, \`toolType\`, \`version\`, \`author\`, \`downloadUrl\`, \`installDetection\`, \`icon\`.

- \`id\`: lowercase kebab-case (\`my-tool\`). Stable forever; changing it loses install history.
- \`version\`: semver \`1.2.3\`.
- \`downloadUrl\`: always \`""\` for tools in a workspace or team library.
- \`category\`: the host's short id (\`ae\`, \`c4d\`, \`houdini\`, \`figma\`, \`os\`, \`photoshop\`, \`illustrator\`, \`blender\`, \`unreal\`, \`unity\`, \`cavalry\`, \`premiere\`, \`zbrush\`, \`touchdesigner\`, \`nuke\`, or the id of a custom host from \`hosts/*.json\`).
- \`icon\`: a lucide icon name, for example \`wand-sparkles\`, \`box\`, \`film\`.
- \`installDetection.relativePath\` is relative to the host's install folder, not to the tool folder. For single-file tools it equals \`fileName\`.
- Unknown top-level fields are rejected. Comments are allowed only as keys starting with \`//\`.
- \`host_tool\` manifests also need \`host\` and \`target\`.
- The hub fills \`publishedAt\` and \`publishedBy\` itself. Do not write them.`

const WORKFLOW_RULES = `## Workflow

1. One folder per tool directly inside the workspace: \`<Workspace>/<Tool Name>/\`. The folder holds \`tool.manifest.json\` and the tool's files.
2. Pick the matching kind from the table. Copy its manifest fields exactly. Do not invent \`toolType\` values.
3. Validate the manifest against \`tool.manifest.schema.json\` (in the workspace root) when you can.
4. Testing: if the Tools Hub MCP server is connected, call \`dev_install\` after \`validate_tool\` so the tool is live-linked into the host app (edits then show up without reinstalling). Without MCP, just leave the finished tool in the workspace: Tools Hub notices new tools and installs them itself (the user may see a Windows admin prompt), so do not tell the user to click Install. Publishing only matters if the user has a team library to share with; many users work alone and never publish.
5. Do not bump \`version\` by hand. Publish bumps it. Only change it if the user asks.
6. Never edit other tools' folders, \`_examples/\`, or files outside the tool you were asked about.
7. Never put secrets, \`node_modules/\`, \`.git/\` or build output in a tool folder. Publish skips them, but keep them out anyway.
8. Folders starting with \`_\` or \`.\` are ignored by the hub.`

const EDITING_RULES = `## Editing an existing tool

When the user asks to change a tool that already exists, do not create a new one.

1. Find its folder: the tool whose \`tool.manifest.json\` has the matching \`id\` (with MCP, call \`get_tool\`, optionally with \`paths\` to limit the files, or \`read_file\` for one file; \`get_install_status\` says whether it is installed).
2. Edit the files in place. Keep the \`id\`, the folder name and \`version\` exactly as they are. Do not make a copy.
3. Keep the manifest valid. With MCP, \`update_tool\` writes the files, validates them and keeps the version. If you already have the files on disk, pass \`fromPath\` instead of their contents, and check the result with \`verify_files\`. For a small change pass \`patches\` (\`{ path, find, replace }\`, where \`find\` must match exactly once) instead of the whole file. \`update_tool\` snapshots the tool first, so \`revert_tool\` undoes a bad change. \`validate_tool\` also lints the payload (ES3 for .jsx, a Python syntax check for .py/.pyp); fix what it reports, and use \`test_tool\` to run Blender, Houdini or Cinema 4D tools headless when those apps are installed.
4. Leave other tools alone. Do not bump \`version\`; Publish does that. Never call \`delete_tool\` or \`uninstall_tool\` unless the user asked to remove the tool.
5. If you cannot write files, reply with the complete contents of each changed file (named exactly as in the tool folder) or a .zip with the same layout. The user drops it onto ${HubConfig.productName}, which updates the tool in place. Files you leave out stay as they are.
6. Finish with one line on what to try in the app.`

const IMPORT_RULES = `## Bringing in tools the user already has

When the user points at a folder of scripts or plugins they already own, do not rebuild them. With MCP:

1. \`scan_folder\` (read-only) lists what ${HubConfig.productName} sees: one entry per tool with its kind, confidence and whether it already has a manifest. A folder of 2+ loose scripts is one package, with \`split\` listing the scripts it could become separately.
2. Ask the user only when it matters: one package or one tool per script, and whether to copy or keep the files where they are.
3. \`import_tools\` with \`paths\`. \`placement: "copy"\` (default) copies into the workspace and never touches the originals. \`placement: "in-place"\` writes manifests where the files are, but only inside the workspace or a team library the user already added (loose files move into their own folder). \`mode: "split"\` makes one tool per script. Pass \`kindKey\` only for items that cannot be recognised (this turns the split offer off).
4. Nothing is installed by importing. If a copy of the script already sits in the host app, tell the user before \`dev_install\`, which replaces it with a live link.
5. Without MCP, tell the user to drop the folder onto ${HubConfig.productName} (or use Add existing tools).`

const HOST_RULES = `## Adding a host app

If the user wants tools for software that is not in the kind table (a developer or AI tool such as Cursor or Claude Code, or another creative app), define the app once as a host. Do not fall back to an \`os\` installer for it.

1. Write \`hosts/<id>.json\` in the workspace (with MCP, call \`create_host\`, then \`validate_host\` to see where each target resolves on this machine).
2. Each key under \`targets\` becomes a kind named \`<id>-<target>\`, so tools can then be created like any built-in kind.
3. \`id\` is lowercase kebab-case and cannot reuse a built-in host id. Target \`type\` is \`folder\` (default, installs the whole tool folder) or \`file\` (installs one file with the target's \`extension\`).
4. \`path\` is where the target lives. It starts with a variable, \`~\` or an absolute path. Variables: \`{home}\`, \`{documents}\`, \`{appData}\`, \`{programFiles}\`, \`{installPath}\`, \`{version}\`. Use \`{ "windows": "...", "mac": "..." }\` when the two platforms differ. Using \`{installPath}\` or \`{version}\` makes the target version-specific: the user then picks the app's install folder in ${HubConfig.productName}, or you add \`detect\` so it is found automatically.
5. \`detect\` is optional. \`exists\` lists paths whose presence means the app is installed. \`scan\` lists folders whose sub-folders are installed copies (filtered by the \`match\` regex; the first capture group of \`version\` is the version label).
6. Optional, but they make later tool building much better: a target's \`setup\` (what the user does after installing so the app loads it), the host's \`notes\` (scripting language/API, file format, gotchas, for agents building tools) and \`docs\` (links).

Example (\`hosts/my-editor.json\`):

\`\`\`json
{
  "id": "my-editor",
  "displayName": "My Editor",
  "icon": "code",
  "detect": { "exists": ["{home}/.my-editor"] },
  "targets": {
    "plugins": { "type": "folder", "path": "{home}/.my-editor/plugins", "setup": "Enable it in Settings > Plugins." },
    "snippets": { "type": "file", "extension": ".json", "path": "{home}/.my-editor/snippets" }
  },
  "notes": "Plugins are JavaScript modules exporting activate(api).",
  "docs": ["https://example.com/my-editor/plugins"]
}
\`\`\``

/** Spec body shared by every output (no top-level title). */
function specBody(): string {
  return `${HubConfig.productName} installs "tools" into creative apps. A tool is a folder with a \`tool.manifest.json\` and the files to install.

${WORKFLOW_RULES}

${MANIFEST_RULES}

${EDITING_RULES}

${IMPORT_RULES}

${HOST_RULES}

## Tool kinds

Use the \`Kind\` column to choose. \`{id}\` stands for the manifest id.

${buildKindTable()}

${buildHostNotes()}
`
}

export function buildSpecMarkdown(): string {
  return `# ${HubConfig.productName}: tool format\n\n${specBody()}`
}

/** How the hub runs `os_tool` installer scripts. */
export const INSTALLER_CONVENTIONS = `## Installer conventions (\`os_tool\`)

- \`platformInstaller.windows.type\`: \`bat\` (run with \`cmd.exe /c\`), \`ps1\` (\`powershell -ExecutionPolicy Bypass -File\`) or \`exe\` (run directly). \`platformInstaller.mac.type\`: \`sh\` or \`command\` (made executable, then run directly, so start with \`#!/bin/bash\`) or \`pkg\` (opens the macOS Installer and waits).
- \`path\` is relative to the tool folder, with forward slashes, and must exist there.
- The working directory is the tool folder. Still refer to files next to the script explicitly: \`"%~dp0payload\\file.txt"\` in a .bat, \`DIR="$(cd "$(dirname "$0")" && pwd)"\` then \`"$DIR/payload/file.txt"\` in a .sh. \`validate_tool\` checks that such references exist.
- Scripts run unattended with the user's permissions: no prompts and no \`pause\`, safe to run twice, exit 0 on success and non-zero with a message on failure.
- Line endings: .bat/.cmd need CRLF and .sh/.command need LF. The MCP server converts them when it writes files; \`validate_tool\` flags (and with \`fix=true\` converts) files written another way.
- \`installDetection.method\` is \`custom\`: ${HubConfig.productName} records the install itself after the script succeeds.
- Anything that installs into a known app should be that app's kind (or a custom host via \`create_host\`), not an installer script.`

/** Everything needed to build one kind: manifest snippet, payload layout, notes and docs. Much smaller than the full spec. */
export function buildKindRecipe(kindKey: string): string | null {
  const kind = getKind(kindKey)
  if (!kind) return null
  const s = PLACEHOLDER
  const manifest = buildManifestForKind(kind, s)
  const starters = buildStarterFiles(kind, s)
  const knowledge = getHostKnowledge(kind.hostId)
  const docs = [...new Set([...(knowledge?.docs ?? []), ...(kind.docs ?? [])])]
  const payload = kind.fileName
    ? `One file: \`${kind.fileName.replace(/\{id\}/g, s.id)}\` (\`fileName\` in the manifest).`
    : 'A folder: everything in the tool folder except the manifest is installed.'
  return [
    `# Kind \`${kind.key}\`: ${kind.hostLabel}, ${kind.label}`,
    '',
    kind.summary,
    '',
    `## Manifest (\`tool.manifest.json\`), with \`${s.id}\` standing for your id`,
    '',
    '```json',
    JSON.stringify(manifest, null, 2),
    '```',
    '',
    'Keep `toolType`, `category` and the kind-specific fields exactly. `create_tool` fills id, name, author and version for you.',
    '',
    '## Payload',
    '',
    payload,
    starters.length ? `Starter files (written by \`create_tool\` unless you pass \`fromPath\`, or \`manifest\` alone): ${starters.map((f) => `\`${f.path}\``).join(', ')}.` : '',
    kind.binary ? 'The real payload is a binary file saved from the app; it cannot be written as text.' : '',
    '',
    `After install: ${kind.howToTest}`,
    '',
    `## Notes`,
    '',
    ...(knowledge?.notes ? [knowledge.notes, ''] : []),
    ...(kind.notes ? [kind.notes, ''] : []),
    ...(docs.length ? [`Docs: ${docs.join(', ')}`, ''] : []),
    ...(kind.toolType === 'os_tool' ? [INSTALLER_CONVENTIONS, ''] : []),
  ]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n')
    .trim()
}

/** Example manifest + starter files for one kind (used in prompts and `_examples/`). */
export function buildKindExample(kindKey: string, spec: Partial<typeof PLACEHOLDER> = {}): string {
  const kind = getKind(kindKey)
  if (!kind) return ''
  const s = { ...PLACEHOLDER, ...spec }
  const manifest = buildManifestForKind(kind, { ...s, id: s.id })
  const files = buildStarterFiles(kind, { ...s, id: s.id })
  const fileList = files.map((f) => `- \`${f.path}\``).join('\n')
  return `Kind \`${kind.key}\` (${kind.hostLabel}: ${kind.label})\n\n\`tool.manifest.json\`:\n\`\`\`json\n${JSON.stringify(manifest, null, 2)}\n\`\`\`\n\nFiles to create:\n${fileList}\n`
}

/** Short human list of hosts, for prompts. */
function hostSummary(): string {
  return listKindHosts()
    .map((h) => `${h.label} (${kindsForHost(h.id).map((k) => k.key).join(', ')})`)
    .join('; ')
}

export function buildAgentsMd(): string {
  return `# Tools Hub workspace

This folder is a ${HubConfig.productName} workspace. Each subfolder is one tool that can be installed into a creative app and shared with a team.

${specBody()}
## Asking for a tool

When the user asks for a new tool: choose the kind, create \`<Tool Name>/\` with \`tool.manifest.json\` and the payload files, then, if the MCP server is connected, call \`dev_install\` so it is ready to test in the host app (workspace tools are live-linked, so later edits show up immediately). Without MCP, leave the finished tool in the workspace: ${HubConfig.productName} notices new tools and installs them itself, so do not tell the user to click Install. Starter examples are in \`_examples/\`.

When the user asks to change an existing tool, follow "Editing an existing tool" above: edit its folder in place and keep its \`id\`, folder name and \`version\`.
`
}

export const CLAUDE_MD = `@AGENTS.md\n`

export function buildSkillMd(): string {
  return `---
name: new-hub-tool
description: Create or edit a Tools Hub tool, or add a new host app (After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner, Nuke, Figma, OS scripts) inside this workspace. Use when the user asks for a new tool, script, plugin, panel, preset or add-on.
---

# New Tools Hub tool

Follow \`AGENTS.md\` in the workspace root; it is the source of truth for the manifest rules and the kind table.

1. Ask which host app and what the tool should do if it is not clear.
2. Pick the kind from the table in \`AGENTS.md\`. Starter files for each kind are in \`_examples/<kind>/\`.
3. Create \`<Tool Name>/\` containing \`tool.manifest.json\` and the payload files. Copy the kind's manifest fields exactly.
4. Check the manifest against \`tool.manifest.schema.json\`.
5. Install it for testing: call \`dev_install\` when the MCP server is connected (workspace tools are live-linked); otherwise leave the finished tool in the workspace: Tools Hub installs new tools itself, so do not tell the user to click Install. Publishing is optional and always the user's decision; do not push it on solo users.

If the Tools Hub MCP server is connected, prefer its \`create_tool\`, \`validate_tool\` and \`dev_install\` tools.

## Editing an existing tool

If the user wants to change a tool that already exists, do not create a new one. Follow "Editing an existing tool" in \`AGENTS.md\`: edit the tool's folder in place and keep its \`id\`, folder name and \`version\`. With MCP, use \`get_tool\` then \`update_tool\`.

## Bringing in existing tools

If the user already has the scripts or plugins, do not rebuild them. Follow "Bringing in tools the user already has" in \`AGENTS.md\`: \`scan_folder\`, then \`import_tools\`.
`
}

export interface HostPromptOptions {
  appName?: string
  workspacePath?: string
  /** Folders Tools Hub already found for this app on the user's computer (starting points for the AI). */
  found?: string[]
  /** Run by Tools Hub without a person watching. */
  unattended?: boolean
}

/** One self-contained prompt that asks any AI to define a host app (a custom app tools can be installed into). */
export function buildHostPrompt(opts: HostPromptOptions = {}): string {
  const app = opts.appName?.trim() || '<the app I use, e.g. Cursor, Ableton Live, Rive>'
  return `Add "${app}" as a host app in ${HubConfig.productName}, so I can build and install tools for it.

Work out, from what you know about ${app} and its documentation:
- Every kind of thing a user can add to it (scripts, plugins, add-ons, devices, presets, skills, ...). Each becomes its own target.
- Where ${app} loads each kind from on Windows and macOS. Prefer user-level folders (a User Library, Documents or ~/.app folder) over bundled program folders, and only include folders the app really reads from.
- What the user must do after installing so ${app} picks it up (enable it, restart, choose it in a menu). Put that in the target's \`setup\`.
- What an agent needs to build these tools (scripting language/API, file format, gotchas). Put that in \`notes\`, with documentation links in \`docs\`.
${opts.unattended ? '\nYou are running unattended: do not ask questions. If you are unsure about a folder, still include your best answer and say so in the target summary.\n' : ''}${opts.found?.length ? `\nTools Hub already found these on my computer, as a starting point:\n${opts.found.map((f) => `- ${f}`).join('\n')}\n` : ''}
Deliver it using the first option that applies:
1. You have the ${HubConfig.productName} MCP tools: call \`find_app\` to see where ${app} is on this computer, \`check_paths\` to confirm your folders, then \`create_host\` (it shows where each folder resolves).
2. You can write files${opts.workspacePath ? `: create \`hosts/<id>.json\` inside ${opts.workspacePath}` : ': create `hosts/<id>.json` in my Tools Hub workspace folder'}.
3. Otherwise reply with the host JSON in one code block. I will paste it into ${HubConfig.productName} (Add host app, Set it up manually, Advanced, Edit as JSON).

${HOST_RULES}`
}

export interface ChatPromptOptions {
  kindKey?: string
  /** Host only: the AI chooses the tool type from that host's kinds. */
  hostId?: string
  toolName?: string
  description?: string
  /** The user's workspace folder, when known, so file-capable agents can write straight into it. */
  workspacePath?: string
}

/** One self-contained prompt that works in any AI app: MCP-connected agents, agents with file access, and chat-only apps. */
export function buildChatPrompt(opts: ChatPromptOptions = {}): string {
  const kind = opts.kindKey ? getKind(opts.kindKey) : undefined
  const name = opts.toolName?.trim() || PLACEHOLDER.name
  const idSpec = { name, id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || PLACEHOLDER.id }

  const hostKinds = !kind && opts.hostId ? kindsForHost(opts.hostId) : []
  const hostLabel = hostKinds[0]?.hostLabel
  const promptHostId = kind?.hostId ?? (hostKinds.length ? opts.hostId : undefined)
  const target = kind
    ? `I want a tool for ${kind.hostLabel}: ${kind.label}. ${kind.summary}`
    : opts.hostId === 'os'
      ? 'I want a tool for an app or workflow that has no preset. Describe the app and how the tool should be installed below; use the custom installer kind.'
      : hostLabel
        ? `I want a tool for ${hostLabel}. Choose whichever tool type below fits what I describe.`
        : `I want a tool for one of: ${hostSummary()}.`

  return `You are helping me build a "tool" for ${HubConfig.productName}, a desktop app that installs scripts and plugins into creative apps.

${target}
Tool name: ${name}
What it should do: ${opts.description?.trim() || '<describe your tool here>'}

The tool is ONE folder named "${name}" containing:
- tool.manifest.json
- all payload files

Deliver it using the first option that applies:
1. You have the ${HubConfig.productName} MCP tools (\`create_tool\`, \`validate_tool\`, \`dev_install\`): if you can write files, write them to a folder and call \`create_tool\` with the kind and \`fromPath\` (that folder); otherwise pass the full file contents in \`files\`. Then \`validate_tool\`, then \`dev_install\`. Nothing else is needed.
2. You can write files${opts.workspacePath ? `: create the folder inside ${opts.workspacePath}` : ''}.
3. Otherwise: reply with a downloadable .zip (or a complete file tree with every file's full contents). I will drop it onto ${HubConfig.productName}, which installs it.

Rules:
- Pick the matching kind below and copy its manifest fields exactly. Do not invent \`toolType\` values.
- Do not include secrets, \`node_modules/\`, \`.git/\` or build output.
- Leave \`version\` at \`1.0.0\`. ${HubConfig.productName} bumps it when the tool is published.

${MANIFEST_RULES}

${kind ? buildKindExample(kind.key, idSpec) : hostKinds.length === 1 ? buildKindExample(hostKinds[0].key, idSpec) : `Available kinds:\n\n${buildKindTable(hostKinds.length ? hostKinds : allKinds())}${hostKinds.length ? `\n\nExample (copy the exact field names, e.g. \`installDetection.method\`, not \`type\`):\n\n${buildKindExample(hostKinds[0].key, idSpec)}` : ''}`}
${promptHostId ? buildHostNotes([promptHostId], `## Notes for ${hostLabel ?? kind?.hostLabel ?? 'this app'}`) + '\n' : ''}
Do not add manifest fields that are not listed. When done, reply with one line on what to try in the app. Do not give install steps: ${HubConfig.productName} installs the tool automatically.`
}

// ─── Edit prompt ─────────────────────────────────────────────────────────────

/** Total bytes of file text inlined into an edit prompt for chat-only AIs. */
export const EDIT_INLINE_CAP = 60 * 1024

export interface EditPromptFile {
  /** Path relative to the tool folder, forward slashes. */
  path: string
  size: number
  /** File text, when it is a text file small enough to inline. Binary or oversized files omit it. */
  text?: string
}

export interface EditPromptOptions {
  toolName: string
  toolId: string
  version: string
  hostLabel: string
  kindLabel?: string
  /** Absolute folder of the (workspace) tool. */
  toolDir: string
  files: EditPromptFile[]
  /** What the user wants changed. */
  request: string
  inlineCap?: number
}

export interface InlineSelection {
  inlined: Array<EditPromptFile & { text: string }>
  skipped: Array<{ path: string; reason: 'binary or unreadable' | 'over the size limit' }>
}

/** Pick which files fit under the cap, in the order given (so put the manifest first). Small files still fit after a large one is skipped. */
export function selectInlineFiles(files: EditPromptFile[], cap: number = EDIT_INLINE_CAP): InlineSelection {
  const inlined: InlineSelection['inlined'] = []
  const skipped: InlineSelection['skipped'] = []
  let used = 0
  for (const f of files) {
    if (f.text === undefined) {
      skipped.push({ path: f.path, reason: 'binary or unreadable' })
    } else if (used + f.size > cap) {
      skipped.push({ path: f.path, reason: 'over the size limit' })
    } else {
      used += f.size
      inlined.push({ ...f, text: f.text })
    }
  }
  return { inlined, skipped }
}

function fenceFor(text: string): string {
  const longest = (text.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length), 0)
  return '`'.repeat(Math.max(3, longest + 1))
}

/** One self-contained prompt that edits an existing tool in place. Works for MCP agents, file-capable agents and chat-only apps. */
export function buildEditPrompt(opts: EditPromptOptions): string {
  const { inlined, skipped } = selectInlineFiles(opts.files, opts.inlineCap)
  const app = opts.kindLabel ? `${opts.hostLabel} (${opts.kindLabel})` : opts.hostLabel

  const contents = inlined
    .map((f) => {
      const fence = fenceFor(f.text)
      return `### \`${f.path}\`\n${fence}\n${f.text.replace(/\n$/, '')}\n${fence}`
    })
    .join('\n\n')
  const notShown = skipped.length
    ? `Not shown (${skipped.map((s) => `\`${s.path}\` ${s.reason}`).join(', ')}). Ask me if you need them.`
    : ''

  return `You are helping me change an existing "tool" in ${HubConfig.productName}, a desktop app that installs scripts and plugins into creative apps.

Tool: ${opts.toolName} (id: ${opts.toolId})
App: ${app}
Version: ${opts.version}
Folder: ${opts.toolDir}

What should change: ${opts.request.trim() || '<describe the change here>'}

Deliver it using the first option that applies:
1. You have the ${HubConfig.productName} MCP tools (\`get_tool\`, \`update_tool\`, \`validate_tool\`, \`dev_install\`): call \`get_tool\` with the id, then \`update_tool\` with \`fromPath\` (files you wrote locally), \`patches\` for small edits, or the full contents of each changed file, then \`validate_tool\`. Nothing else is needed.
2. You can read and write files: edit the files in place at the folder above.
3. Otherwise: reply with the complete contents of each changed file, named exactly as listed below, or a downloadable .zip with the same layout. I will drop it onto ${HubConfig.productName}, which updates the tool in place. Files you leave out stay as they are.

Rules:
- Edit in place. Keep the id \`${opts.toolId}\`, the folder name and version \`${opts.version}\` exactly as they are. Do not create a new tool or a copy.
- Keep \`tool.manifest.json\` valid. Change it only if the request needs it.
- Do not touch other tools or any file outside this folder.
- Do not include secrets, \`node_modules/\`, \`.git/\` or build output.

${MANIFEST_RULES}

Files in this tool:
${opts.files.map((f) => `- \`${f.path}\``).join('\n')}
${contents ? `\nCurrent contents, for working without file access:\n\n${contents}\n` : ''}${notShown ? `\n${notShown}\n` : ''}
When done, reply with one line on what to try in the app. Do not give install steps.`
}

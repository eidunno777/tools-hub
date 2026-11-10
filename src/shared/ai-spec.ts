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
import { TOOL_KINDS, buildManifestForKind, buildStarterFiles, getKind, kindsForHost, listKindHosts, type ToolKind } from './tool-kinds'
import { HubConfig } from './hub.config'

const PLACEHOLDER = {
  id: 'example-tool',
  name: 'Example Tool',
  description: 'One sentence describing what the tool does.',
  author: 'Your Name',
}

/** Markdown table of every supported kind. Generated from TOOL_KINDS. */
export function buildKindTable(kinds: ToolKind[] = TOOL_KINDS): string {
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

const MANIFEST_RULES = `## Manifest rules (\`tool.manifest.json\`)

Required fields: \`id\`, \`name\`, \`description\`, \`category\`, \`toolType\`, \`version\`, \`author\`, \`downloadUrl\`, \`installDetection\`, \`icon\`.

- \`id\`: lowercase kebab-case (\`my-tool\`). Stable forever; changing it loses install history.
- \`version\`: semver \`1.2.3\`.
- \`downloadUrl\`: always \`""\` for tools in a workspace or shared folder.
- \`category\`: the host's short id (\`ae\`, \`c4d\`, \`houdini\`, \`figma\`, \`os\`, \`photoshop\`, \`illustrator\`, \`blender\`, \`unreal\`, \`unity\`, \`cavalry\`, \`premiere\`, \`zbrush\`, \`touchdesigner\`).
- \`icon\`: a lucide icon name, for example \`wand-sparkles\`, \`box\`, \`film\`.
- \`installDetection.relativePath\` is relative to the host's install folder, not to the tool folder. For single-file tools it equals \`fileName\`.
- Unknown top-level fields are rejected. Comments are allowed only as keys starting with \`//\`.
- \`host_tool\` manifests also need \`host\` and \`target\`.
- The hub fills \`publishedAt\` and \`publishedBy\` itself. Do not write them.`

const WORKFLOW_RULES = `## Workflow

1. One folder per tool directly inside the workspace: \`<Workspace>/<Tool Name>/\`. The folder holds \`tool.manifest.json\` and the tool's files.
2. Pick the matching kind from the table. Copy its manifest fields exactly. Do not invent \`toolType\` values.
3. Validate the manifest against \`tool.manifest.schema.json\` (in the workspace root) when you can.
4. Testing: if the Tools Hub MCP server is connected, call \`dev_install\` after \`validate_tool\` so the tool is live-linked into the host app (edits then show up without reinstalling). Without MCP, just leave the finished tool in the workspace: Tools Hub notices new tools and installs them itself (the user may see a Windows admin prompt), so do not tell the user to click Install. Publishing only matters if the user has a shared folder to share with; many users work alone and never publish.
5. Do not bump \`version\` by hand. Publish bumps it. Only change it if the user asks.
6. Never edit other tools' folders, \`_examples/\`, or files outside the tool you were asked about.
7. Never put secrets, \`node_modules/\`, \`.git/\` or build output in a tool folder. Publish skips them, but keep them out anyway.
8. Folders starting with \`_\` or \`.\` are ignored by the hub.`

/** Spec body shared by every output (no top-level title). */
function specBody(): string {
  return `${HubConfig.productName} installs "tools" into creative apps. A tool is a folder with a \`tool.manifest.json\` and the files to install.

${WORKFLOW_RULES}

${MANIFEST_RULES}

## Tool kinds

Use the \`Kind\` column to choose. \`{id}\` stands for the manifest id.

${buildKindTable()}
`
}

export function buildSpecMarkdown(): string {
  return `# ${HubConfig.productName}: tool format\n\n${specBody()}`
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
`
}

export const CLAUDE_MD = `@AGENTS.md\n`

export function buildSkillMd(): string {
  return `---
name: new-hub-tool
description: Create or edit a Tools Hub tool (After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner, Figma, OS scripts) inside this workspace. Use when the user asks for a new tool, script, plugin, panel, preset or add-on.
---

# New Tools Hub tool

Follow \`AGENTS.md\` in the workspace root; it is the source of truth for the manifest rules and the kind table.

1. Ask which host app and what the tool should do if it is not clear.
2. Pick the kind from the table in \`AGENTS.md\`. Starter files for each kind are in \`_examples/<kind>/\`.
3. Create \`<Tool Name>/\` containing \`tool.manifest.json\` and the payload files. Copy the kind's manifest fields exactly.
4. Check the manifest against \`tool.manifest.schema.json\`.
5. Install it for testing: call \`dev_install\` when the MCP server is connected (workspace tools are live-linked); otherwise leave the finished tool in the workspace: Tools Hub installs new tools itself, so do not tell the user to click Install. Publishing is optional and always the user's decision; do not push it on solo users.

If the Tools Hub MCP server is connected, prefer its \`create_tool\`, \`validate_tool\` and \`dev_install\` tools.
`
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
1. You have the ${HubConfig.productName} MCP tools (\`create_tool\`, \`validate_tool\`, \`dev_install\`): call \`create_tool\` with the kind and the full file contents, then \`validate_tool\`, then \`dev_install\`. Nothing else is needed.
2. You can write files${opts.workspacePath ? `: create the folder inside ${opts.workspacePath}` : ''}.
3. Otherwise: reply with a downloadable .zip (or a complete file tree with every file's full contents). I will drop it onto ${HubConfig.productName}, which installs it.

Rules:
- Pick the matching kind below and copy its manifest fields exactly. Do not invent \`toolType\` values.
- Do not include secrets, \`node_modules/\`, \`.git/\` or build output.
- Leave \`version\` at \`1.0.0\`. ${HubConfig.productName} bumps it when the tool is published.

${MANIFEST_RULES}

${kind ? buildKindExample(kind.key, idSpec) : hostKinds.length === 1 ? buildKindExample(hostKinds[0].key, idSpec) : `Available kinds:\n\n${buildKindTable(hostKinds.length ? hostKinds : TOOL_KINDS)}${hostKinds.length ? `\n\nExample (copy the exact field names, e.g. \`installDetection.method\`, not \`type\`):\n\n${buildKindExample(hostKinds[0].key, idSpec)}` : ''}`}
Do not add manifest fields that are not listed. When done, reply with one line on what to try in the app. Do not give install steps: ${HubConfig.productName} installs the tool automatically.`
}

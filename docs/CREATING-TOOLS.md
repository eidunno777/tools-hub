# Creating a Tool

A tool = a folder containing a `tool.manifest.json` plus the files to install. Put it inside any source folder the hub watches; it appears on the next scan (≤5 min, or hit refresh). No rebuild needed.

## 0. Easiest: use the skill

Open this repo in Cursor and ask: *"Use new-hub-tool: <what the tool does, for which app>."* It builds the tool and manifest in your source folder (skill: `.cursor/skills/new-hub-tool`). The steps below are the manual route.

## 1. Scaffold

```bash
node scripts/create-hub-tool.mjs "<source-folder>/My Tool"
```

Answer the prompts (type, name, id, version, category, detection). Or use the `ewl-new-tool` Cursor skill to also create a GitHub repo + Drive sync hook.

## 2. Layout

```
<source root>/
  My Tool/
    tool.manifest.json
    MyTool.jsx            <- files to install
```

The scanner looks at most 2 levels below the source root.

## 3. Minimal manifest

```json
{
  "id": "my-tool",
  "name": "My Tool",
  "description": "What it does.",
  "category": "ae",
  "toolType": "jsx_script",
  "version": "1.0.0",
  "author": "You",
  "downloadUrl": "https://example.com/unused-for-local.zip",
  "icon": "🛠",
  "localSourcePath": "My Tool",
  "installDetection": { "method": "file_exists", "relativePath": "MyTool.jsx" }
}
```

- `id`: kebab-case, permanent.
- `version`: semver. **Bump it to push an update** — the hub compares against its install ledger.
- `localSourcePath`: folder (relative to the source root) holding the files.

## 4. Pick a `toolType`

| Type | Installs to |
|---|---|
| `jsx_script` | After Effects Scripts (or ScriptUI Panels with `isScriptUIPanel: true`) |
| `cep_extension` | AE CEP extensions |
| `ae_preset` / `ae_template` / `ae_plugin` | AE presets / templates / plug-ins |
| `c4d_plugin` / `c4d_script` | Cinema 4D plugins / scripts |
| `houdini_package` | Houdini `packages/` |
| `figma_plugin` | Opens `openUrl` in the browser |
| `os_tool` | Runs `platformInstaller` (`bat`/`ps1`/`exe` on Windows, `sh` on Mac) |
| `bundle` | Copies a full tree to `installRoot`, with `postInstall`/`preUninstall` scripts |

Full field reference: [MANIFEST.md](MANIFEST.md). Invalid manifests still load but show up under **Settings → Manifest Warnings**.

## 5. Update workflow

1. Edit the files.
2. Bump `version` in `tool.manifest.json`.
3. Sync to the source folder (Drive hook on commit, or copy manually).
4. Users see an update badge on next scan.

## 6. Sharing

- **Personal/team folder:** share the synced folder; others add it under **Settings → Sources**.
- **GitHub repo:** publish manifests/release assets and add it as a GitHub source (untrusted by default; installs of `os_tool`/`bundle` prompt first).
- Optional `hub.json` at a source root defines its name and categories.

See [SOURCES.md](SOURCES.md) and [HOSTS.md](HOSTS.md) (adding support for a new host app).

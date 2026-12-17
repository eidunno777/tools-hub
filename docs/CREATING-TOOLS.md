# Creating a Tool by Hand

Most people never need this page. The quick routes are in [FOR-ARTISTS.md](FOR-ARTISTS.md): ask an AI, or click **+ → New tool**.

A tool is a folder with a `tool.manifest.json` and the files to install. Drop it in a source folder and it appears on the next scan (up to 5 minutes, or hit refresh).

## 1. Scaffold

```bash
node scripts/create-hub-tool.mjs "<source-folder>/My Tool"
```

Answer the prompts (type, name, id, version, category, detection).

## 2. Layout

```
<source root>/
  My Tool/
    tool.manifest.json
    MyTool.jsx            <- files to install
```

The scanner looks up to 2 levels below the source root.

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
  "downloadUrl": "",
  "icon": "wand-sparkles",
  "installDetection": { "method": "file_exists", "relativePath": "MyTool.jsx" }
}
```

- `id`: lowercase kebab-case, permanent.
- `version`: semver. Bump it to push an update.
- `downloadUrl`: leave empty for local and shared folders.

All fields: [MANIFEST.md](MANIFEST.md). Invalid manifests still load but appear under **Settings → Manifest Warnings**.

## 4. Pick a `toolType`

| Type | Installs to |
|---|---|
| `jsx_script` | After Effects Scripts (or ScriptUI Panels with `isScriptUIPanel: true`) |
| `cep_extension` | After Effects CEP extensions |
| `ae_preset` / `ae_template` / `ae_plugin` | After Effects presets, templates, plug-ins |
| `c4d_plugin` / `c4d_script` | Cinema 4D plugins, scripts |
| `houdini_package` | Houdini `packages/` |
| `host_tool` | Any other supported app (needs `host` and `target`, see [HOSTS.md](HOSTS.md)) |
| `figma_plugin` | Opens `openUrl` in the browser |
| `os_tool` | Runs `platformInstaller` (`bat`/`ps1`/`exe` on Windows, `sh` on Mac) |
| `bundle` | Copies a full tree to `installRoot`, with `postInstall`/`preUninstall` scripts |

## 5. Update a tool

**Workspace tools (recommended).** Edit with AI, then **Publish**. Workspace tools are live-linked, so changes show up in the app without reinstalling, and Publish sets the version. Don't bump `version` by hand.

**Hand-managed source folders.** Edit the files, bump `version`, sync the folder. Users see an update badge on their next scan.

## 6. Share

- **Shared folder:** teammates add it under **Settings → Tool Sources**.
- **GitHub repo:** add it as a GitHub source. It is untrusted by default, so `os_tool` and `bundle` installs ask first.
- An optional `hub.json` at a source root sets its name and categories.

More: [SOURCES.md](SOURCES.md) · [HOSTS.md](HOSTS.md) · [AGENT-TOOLS.md](AGENT-TOOLS.md)

---
name: new-hub-tool
description: Creates a new tool for the Tools Manager (Tools Hub): builds the script/plugin, writes a valid tool.manifest.json, and places it in the user's shared tools folder so it installs from the app and syncs to teammates. Use when the user wants to make, add, or register a new tool, script, plugin, preset, or template for After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, Figma, or the OS.
---

# New hub tool

The goal is one folder per tool inside the user's synced tools folder. The app discovers it on the next scan, with no rebuild.

## Steps

1. **Gather (ask only what's missing):** what the tool does, the host app, and a display name. Infer the `toolType` from the host (table below).
2. **Find the tools folder.** Read the app's `settings.json` (Windows: `%APPDATA%\<app name>\settings.json`, macOS: `~/Library/Application Support/<app name>/settings.json`; the app name is `EWL Tools Manager` when packaged, `ewl-tools` in dev) and use the first enabled `folder` source `path`. If it can't be found, ask the user for the folder.
3. **Create `<tools folder>/<Tool Name>/`** and build the tool there. Keep it simple and test-friendly. Tell the user how to try it by hand in the host app.
4. **Write `tool.manifest.json`** in that folder. Required: `id` (kebab-case, permanent), `name`, `description`, `category`, `toolType`, `version` (start `1.0.0`), `author`, `downloadUrl` (any https URL, unused for local sources), `icon` (emoji), `installDetection`. Add `localSourcePath` set to the tool's folder name (relative to the source root). Validate against `schema/tool.manifest.v1.json`; field reference is `docs/MANIFEST.md`.
5. **Verify:** `installDetection.relativePath` must match an installed file name, and the JSON must parse.
6. **Tell the user:** open the manager, press Rescan, and install the tool from its card. If the folder is shared (Drive/Dropbox/network), teammates get it automatically.

## Host to toolType

| Host | toolType |
|---|---|
| After Effects | `jsx_script` (add `isScriptUIPanel: true` for a dockable panel), `cep_extension`, `ae_preset`, `ae_template`, `ae_plugin` |
| Cinema 4D | `c4d_script`, `c4d_plugin` |
| Houdini | `houdini_package` |
| Figma | `figma_plugin` (set `openUrl`) |
| OS | `os_tool` (set `platformInstaller`) or `bundle` |

`category` is `ae`, `c4d`, `houdini`, `figma`, `os`, `photoshop`, `illustrator`, or `blender`.

## Updating an existing tool

Edit the files and **bump `version`** in its manifest. Users then see an Update button. Never change `id`.

## Optional: a repo per tool

If the user wants version control or GitHub sharing, `git init` inside the tool folder, or publish to GitHub and have teammates add the repo as a GitHub source (Settings).

## Rules

- Do not edit the repo's `catalog.json`; tools are discovered from manifests.
- Manifests from GitHub sources are untrusted by default; don't add `os_tool`/`bundle` installers unless needed.

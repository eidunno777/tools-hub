---
name: new-hub-tool
description: Creates a new tool for Tools Hub: builds the script/plugin, writes a valid tool.manifest.json, and places it in the user's workspace folder as a draft they can test and then Publish. Use when the user wants to make, add, or register a new tool, script, plugin, preset, or template for After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner, Figma, or the OS.
---

# New hub tool

The goal is one folder per tool inside the user's **workspace** (private, local). The app discovers it on the next scan, shows it as a Draft, and the user clicks **Publish** to copy it to the shared folder with a version bump. If the `tools-hub` MCP server is connected, prefer its `create_tool` and `validate_tool` tools over hand-writing files.

## Steps

1. **Gather (ask only what's missing):** what the tool does, the host app, and a display name. Infer the `toolType` from the host (table below).
2. **Find the workspace.** If the current folder already contains `AGENTS.md` and `tool.manifest.schema.json`, it is the workspace. Otherwise read the app's `settings.json` (Windows: `%APPDATA%\<app name>\settings.json`, macOS: `~/Library/Application Support/<app name>/settings.json`; the app name is `Tools Hub` when packaged, `ewl-tools` in dev) and use `workspacePath`. If it isn't set, ask the user to choose a workspace in Settings, or for the folder.
3. **Create `<workspace>/<Tool Name>/`** and build the tool there. Keep it simple and test-friendly. Tell the user how to try it by hand in the host app.
4. **Write `tool.manifest.json`** in that folder. Required: `id` (kebab-case, permanent), `name`, `description`, `category`, `toolType`, `version` (start `1.0.0`), `author`, `downloadUrl` (any https URL, unused for local sources), `icon` (emoji), `installDetection`. Do not set `_draft` or `publishedAt`; the hub manages them. Validate against `schema/tool.manifest.v1.json`; field reference is `docs/MANIFEST.md`.
5. **Verify:** `installDetection.relativePath` must match an installed file name, and the JSON must parse.
6. **Tell the user:** open Tools Hub, press Rescan, and click **Install** on the Draft card to test (workspace tools are live-linked into the host, so later edits show up immediately). When happy, click **Publish**; teammates who share that folder see an Update badge.

## Host to toolType

| Host | toolType |
|---|---|
| After Effects | `jsx_script` (add `isScriptUIPanel: true` for a dockable panel), `cep_extension`, `ae_preset`, `ae_template`, `ae_plugin` |
| Cinema 4D | `c4d_script`, `c4d_plugin` |
| Houdini | `houdini_package` |
| Figma | `figma_plugin` (set `openUrl`) |
| OS | `os_tool` (set `platformInstaller`) or `bundle` |
| Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner | `host_tool` with `host` and `target` (below) |

`category` is `ae`, `c4d`, `houdini`, `figma`, `os`, `photoshop`, `illustrator`, `blender`, `unreal`, `unity`, `cavalry`, `premiere`, `zbrush`, or `touchdesigner`.

### `host_tool`

Set `host` (adapter id) and `target`. Files install as: `fileName` → that single file; `files` → each listed `{source, destination}`; neither → the whole tool folder as `<folderName or id>/`. `installDetection.relativePath` is relative to the target folder (e.g. `MyPlugin/MyPlugin.uplugin`). Set `requiresAppVersion: true` for version-specific targets (marked ◆), `false` for user-level ones.

| host | targets |
|---|---|
| `photoshop` | `scripts`◆ `actions`◆ `patterns`◆ `brushes`◆ `plugins`◆ `user-scripts` |
| `illustrator` | `scripts`◆ `plugins`◆ |
| `blender` | `addons`◆ `scripts`◆ `user-addons` |
| `unreal` | `plugins`◆ (`Engine/Plugins/Marketplace`) `python`◆ |
| `unity` | `asset-store` (`.unitypackage`), `packages`◆ / `assets`◆ (project folder; user sets it in Settings) |
| `cavalry` | `scripts`, `user-data` |
| `premiere` | `plugins` (shared MediaCore), `cep`, `uxp` |
| `zbrush` | `plugins`◆ (`ZStartup/ZPlugs64`) `scripts`◆ (`ZScripts`) |
| `touchdesigner` | `palette`, `plugins` (`~/Documents/Derivative`) |

## Updating an existing tool

Edit the files in the workspace. Publish bumps `version` automatically (patch by default), so don't bump it by hand unless asked. Never change `id`.

## Optional: git

Git is optional and invisible to the hub. See `docs/GIT-RECIPE.md`.

## Rules

- Do not edit the repo's `catalog.json`; tools are discovered from manifests.
- Manifests from GitHub sources are untrusted by default; don't add `os_tool`/`bundle` installers unless needed.

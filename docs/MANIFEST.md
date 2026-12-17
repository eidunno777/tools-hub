# Tool Manifest Reference (`tool.manifest.json`)

Every tool in a hub source is described by a `tool.manifest.json` file placed in
the tool's own sub-directory. The scanner finds it by walking up to two levels
deep from the source root.

A machine-readable JSON Schema lives at [`schema/tool.manifest.v1.json`](../schema/tool.manifest.v1.json).
The hub validates each manifest on scan and surfaces warnings in the Settings panel.

---

## Minimal example

```json
{
  "id": "my-ae-script",
  "name": "My After Effects Script",
  "description": "Does something useful in After Effects.",
  "category": "ae",
  "toolType": "jsx_script",
  "version": "1.0.0",
  "author": "Your Name",
  "downloadUrl": "https://example.com/my-ae-script-1.0.0.zip",
  "icon": "🎬",
  "installDetection": {
    "method": "file_exists",
    "relativePath": "my-ae-script.jsx"
  }
}
```

---

## Required fields

| Field | Type | Description |
|---|---|---|
| `id` | `string` | Unique kebab-case identifier. **Stable** — changing it loses install history. |
| `name` | `string` | Display name shown in the hub. |
| `description` | `string` | Short description (1–2 sentences). |
| `category` | `string` | Host app or group. Standard values: `ae`, `c4d`, `houdini`, `figma`, `os`, `photoshop`, `illustrator`, `blender`, `unreal`, `unity`, `cavalry`, `premiere`, `zbrush`, `touchdesigner`, `nuke`. |
| `toolType` | `string` | Install strategy. See [Tool Types](#tool-types) below. |
| `version` | `string` | SemVer string, e.g. `1.2.3`. |
| `author` | `string` | Author name or org. |
| `downloadUrl` | `string` | HTTPS URL to the download asset (zip, exe, …). |
| `sha256` | `string` | Optional SHA-256 (64 hex chars) of the asset. Downloads from GitHub sources that don't match are rejected. |
| `icon` | `string` | Emoji or HTTPS image URL. |
| `installDetection` | `object` | How the hub checks if the tool is installed. |

### `installDetection`

```json
{
  "method": "file_exists",
  "relativePath": "my-script.jsx"
}
```

| Field | Values | Description |
|---|---|---|
| `method` | `file_exists` \| `folder_exists` \| `registry_check` \| `custom` | Detection strategy. |
| `relativePath` | `string` | Path relative to the host's install target (for `file_exists` / `folder_exists`). |
| `absolutePath` | `string` or `{ windows, mac }` | Absolute path for `registry_check` / `custom`. |

---

## Tool types

| `toolType` | Host | What gets installed |
|---|---|---|
| `jsx_script` | After Effects | `.jsx` → AE Scripts or ScriptUI Panels directory |
| `cep_extension` | After Effects | folder → AE CEP extensions directory |
| `ae_preset` | After Effects | `.ffx` → AE Animation Presets directory |
| `ae_template` | After Effects | folder → AE Templates directory |
| `ae_plugin` | After Effects | folder → AE Plug-ins directory |
| `c4d_plugin` | Cinema 4D | folder → C4D plugins directory |
| `c4d_script` | Cinema 4D | `.py` → C4D scripts directory |
| `figma_plugin` | Figma | opens `openUrl` in the browser (Figma handles installs) |
| `houdini_package` | Houdini | folder + package JSON → Houdini packages directory |
| `os_tool` | OS | runs `platformInstaller` (bat/ps1/exe/sh) |
| `bundle` | any | copies a directory tree; optionally runs post-install scripts |
| `host_tool` | Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner, Nuke | copies files to the adapter's `target` folder. Requires `host` + `target` (see [HOSTS.md](HOSTS.md)) |

`host_tool` copy rules: `files` → each `{source, destination}` into the target folder; else `fileName` → that one file; else the whole tool folder as `<folderName or id>/`. `installDetection.relativePath` is relative to the target folder. Set `requiresAppVersion: true` when the target lives inside a host version.

```json
{
  "id": "my-zbrush-plugin", "toolType": "host_tool", "host": "zbrush", "target": "plugins",
  "requiresAppVersion": true, "fileName": "MyPlugin.zsc",
  "installDetection": { "method": "file_exists", "relativePath": "MyPlugin.zsc" }
}
```

---

## Optional fields

| Field | Type | Description |
|---|---|---|
| `fileName` | `string` | Override the saved filename for the downloaded asset. |
| `folderName` | `string` | Override the extracted folder name. |
| `requiresAppVersion` | `boolean` | If `true`, user must pick a host version before install. |
| `appId` | `aftereffects` \| `cinema4d` \| `houdini` | Forces a specific host adapter (overrides category inference). |
| `files` | `Array<{source, destination}>` | Explicit file-copy list for multi-file tools. |
| `platformInstaller` | `object` | Native installer for `os_tool`. See below. |
| `openUrl` | `string` | HTTPS URL opened after install (used by `figma_plugin`). |
| `isScriptUIPanel` | `boolean` | AE scripts: install into ScriptUI Panels instead of Scripts. |
| `localSourcePath` | `string` | Relative path inside the source folder to the download asset. |
| `minManagerVersion` | `string` | Minimum hub version required to install. |

### `platformInstaller`

```json
{
  "platformInstaller": {
    "windows": { "type": "bat", "path": "install.bat" },
    "mac": { "type": "sh", "path": "install.sh" }
  }
}
```

### Bundle-only fields

| Field | Type | Description |
|---|---|---|
| `installRoot` | `{ windows?, mac? }` | Directory the bundle is copied into. Supports `~` and `%USERPROFILE%`. |
| `preserveOnUpdate` | `string[]` | Path prefixes inside `installRoot` to skip on update copy. |
| `requires` | `{ node?: string }` | Hard prerequisites checked before install (semver range). |
| `postInstall` | `{ windows?, mac? }` | Script to run after a fresh install. |
| `postUpdate` | `{ windows?, mac? }` | Script to run after an in-place update. |
| `preUninstall` | `{ windows?, mac? }` | Script to run before uninstall. |

---

## Generated manifests

When you bring in existing tools (drop them on the window, **Add existing tools…**, **Needs setup**, or the `import_tools` agent tool), Tools Hub writes the manifest for you from what it finds in the files. A folder of several scripts becomes one tool whose `files` list names every script, or one manifest per script if you split it. The `id` comes from the name and is made unique. A manifest is never written at the root of a shared folder source. Review or edit the result like any other manifest.

## Platform path strings

All path fields support `~` (home directory) and environment variables in
`%VAR%` (Windows) or `$VAR` (macOS/Linux) syntax. They are resolved at
install time by the hub, not by the script itself.

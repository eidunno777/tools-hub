# Supported Apps

Tools Hub finds your installed creative apps and works out where each kind of tool belongs. You never need to hunt for these folders.

**Supported:** After Effects, Photoshop, Illustrator, Premiere Pro, Cinema 4D, Houdini, Blender, Unreal, Unity, Cavalry, ZBrush, TouchDesigner, Nuke and Figma. Any other app with a tools folder can be [added in a few clicks](#adding-your-own-host-app-no-code).

If an app isn't found, set its folder under **Settings → Host Apps**.

The rest of this page is reference for developers.

## Built-in adapters and targets

A **host adapter** (`src/main/hosts/<id>.ts`) detects an app's installed versions and maps each **target** to a folder. Legacy `toolType`s (`jsx_script`, `c4d_plugin`, `houdini_package`) use built-in AE, C4D and Houdini logic. `toolType: "host_tool"` with `host` and `target` goes through the adapter, with no code changes needed.

◆ = lives inside a specific host version (user picks the version; `requiresAppVersion: true`). Others are user-level (`requiresAppVersion: false`).

| `host` | Detected from | Targets → folder |
|---|---|---|
| `photoshop` | `Adobe\Adobe Photoshop *` | `scripts`◆ → `<install>\Presets\Scripts` (the only folder File > Scripts reads; needs admin, so Windows shows a UAC prompt); `actions`◆ `patterns`◆ `brushes`◆ → user `Presets\…` (`app-*` targets use the install folder); `plugins`◆ → `Plug-ins` |
| `illustrator` | `Adobe\Adobe Illustrator *` | `scripts`◆ `plugins`◆ |
| `blender` | `Blender Foundation\Blender *` | `addons`◆ `scripts`◆ `user-addons` |
| `unreal` | `Epic Games\UE_*` | `plugins`◆ → `Engine/Plugins/Marketplace`; `python`◆ → `Engine/Content/Python` |
| `unity` | `Unity\Hub\Editor\*` | `asset-store` → Asset Store cache (`.unitypackage`); `packages`◆ / `assets`◆ → a **project** folder: set it under Settings → Host Apps → Unity |
| `cavalry` | `Cavalry*` | `scripts`, `user-data` → per-user Cavalry folder (`%APPDATA%\Cavalry`, `~/Library/Application Support/Cavalry`) |
| `premiere` | `Adobe\Adobe Premiere Pro *` | `plugins` → shared `Adobe/Common/Plug-ins/7.0/MediaCore` (needs admin); `cep`; `uxp` |
| `zbrush` | `ZBrush*` (incl. `Maxon`, `Pixologic` folders) | `plugins`◆ → `ZStartup/ZPlugs64`; `scripts`◆ → `ZScripts` |
| `touchdesigner` | `Derivative\TouchDesigner*` | `palette`, `plugins` → `~/Documents/Derivative/…` |
| `nuke` | `Nuke<ver>` (e.g. `Nuke15.1v3`) | `gizmos`, `python` → `~/.nuke` (`%USERPROFILE%\.nuke` on Windows) |

Legacy-only: `aftereffects`, `cinema4d`, `houdini` (via their `toolType`s), `figma`, `os`.

Cavalry, TouchDesigner and Nuke user-folder paths and the Premiere/ZBrush locations follow each app's documented layout but should be verified on your machine.

## Adding your own host app (no code)

Any app with a folder that tools can be installed into (an AI assistant's skills, an editor's plugins, a music app's scripts) can be added without touching the hub's source.

- **In the app:** Settings → Host Apps → *Add host app*. Click **Copy AI prompt** to let your AI set it up, or fill in the form: the app's name, where it's installed (optional), and each kind of tool it takes (a name, folder or single file, and the destination folder). Picking a folder is converted to a portable path automatically. Id, per-OS paths and **Edit as JSON** live under Advanced.
- **With an AI agent:** ask it to add the app. It calls the `create_host` MCP tool (and `validate_host` to check the paths).
- **By hand:** write `hosts/<id>.json` (schema: [`schema/host.manifest.v1.json`](../schema/host.manifest.v1.json)).

```json
{
  "id": "my-editor",
  "displayName": "My Editor",
  "detect": { "exists": ["{home}/.my-editor"] },
  "targets": {
    "plugins": { "type": "folder", "path": "{home}/.my-editor/plugins" },
    "snippets": { "type": "file", "extension": ".json", "path": { "windows": "{appData}/MyEditor/snippets", "mac": "{home}/Library/MyEditor/snippets" } }
  }
}
```

Each target becomes a tool kind named `<id>-<target>` (`my-editor-plugins`), usable in New Tool, import, the MCP server and the AI prompt. Tools made for it are ordinary `host_tool` manifests with `host: "my-editor"` and `target: "plugins"`.

Path variables: `{home}`, `{documents}`, `{appData}`, `{programFiles}`, `{installPath}`, `{version}` and a leading `~`. `{installPath}` / `{version}` (filled from `detect.scan`) make a target version-specific.

**Where host files live**

| Folder | Scope |
|---|---|
| `<workspace>/hosts/` | Shared with the workspace |
| `<shared folder>/hosts/` | Team-wide; only loaded when the shared folder is marked **trusted**, because a host decides where files get written |
| `<userData>/hosts/` | This computer only |

Built-in host ids (`photoshop`, `blender`, ...) cannot be redefined.

## Adding a new built-in host adapter

Only needed when detection or installation needs real code. Otherwise use a host file above.

1. Create `src/main/hosts/<id>.ts` (see `zbrush.ts` for a minimal example):

```ts
import type { HostAdapter } from './types'
import { scanInstalls, withOverride, programFiles } from './util'

export const MyAppAdapter: HostAdapter = {
  id: 'myapp',
  displayName: 'My App',
  async detect(overrides = {}) {
    return withOverride('myapp', overrides, () => scanInstalls(programFiles(), /^MyApp/i))
  },
  resolveTarget(target, install) {
    switch (target) {
      case 'plugins': return `${install.installPath}/plugins`
      default: return null
    }
  },
}
```

2. Register it in the `ADAPTERS` array in `src/main/hosts/registry.ts`.
3. Add a label to `HOST_LABELS` in `SettingsPanel.tsx` and `HOST_DISPLAY_NAMES` in `src/shared/app-versions.ts`.
4. Add the id to `RESERVED_HOST_IDS` in `src/shared/host-defs.ts` so host files cannot redefine it.
5. Document targets in the table above.

`resolveTarget` must return an **absolute** path. A relative or `null` result means the target needs a host version; the hub then asks the user to pick one.

## Manual path overrides

**Settings → Host Apps** stores a path per host in `settings.json` (`hostOverrides.<id>`). It replaces auto-detection for that host.

# Host Adapters

A **host adapter** (`src/main/hosts/<id>.ts`) tells the hub how to detect installed versions of a host app and which folder a logical **target** maps to. Tools reach an adapter two ways:

- Legacy `toolType`s (`jsx_script`, `c4d_plugin`, `houdini_package`, …) use the built-in AE / C4D / Houdini logic.
- `toolType: "host_tool"` with `host` + `target` in the manifest goes through the adapter generically. No code changes needed to ship a tool for any host below.

## Built-in adapters and targets

◆ = lives inside a specific host version (user picks the version; `requiresAppVersion: true`). Others are user-level (`requiresAppVersion: false`).

| `host` | Detected from | Targets → folder |
|---|---|---|
| `photoshop` | `Adobe\Adobe Photoshop *` | `scripts`◆ `actions`◆ `patterns`◆ `brushes`◆ `plugins`◆ → `Presets\…` / `Plug-ins`; `user-scripts` → `Documents\Adobe\Photoshop\<ver> Settings\Scripts` |
| `illustrator` | `Adobe\Adobe Illustrator *` | `scripts`◆ `plugins`◆ |
| `blender` | `Blender Foundation\Blender *` | `addons`◆ `scripts`◆ `user-addons` |
| `unreal` | `Epic Games\UE_*` | `plugins`◆ → `Engine/Plugins/Marketplace`; `python`◆ → `Engine/Content/Python` |
| `unity` | `Unity\Hub\Editor\*` | `asset-store` → Asset Store cache (`.unitypackage`); `packages`◆ / `assets`◆ → a **project** folder: set it under Settings → Host App Overrides → Unity |
| `cavalry` | `Cavalry*` | `scripts`, `user-data` → per-user Cavalry folder (`%APPDATA%\Cavalry`, `~/Library/Application Support/Cavalry`) |
| `premiere` | `Adobe\Adobe Premiere Pro *` | `plugins` → shared `Adobe/Common/Plug-ins/7.0/MediaCore` (needs admin); `cep`; `uxp` |
| `zbrush` | `ZBrush*` (incl. `Maxon`, `Pixologic` folders) | `plugins`◆ → `ZStartup/ZPlugs64`; `scripts`◆ → `ZScripts` |
| `touchdesigner` | `Derivative\TouchDesigner*` | `palette`, `plugins` → `~/Documents/Derivative/…` |

Legacy-only: `aftereffects`, `cinema4d`, `houdini` (via their `toolType`s), `figma`, `os`.

Cavalry and TouchDesigner user-folder paths and the Premiere/ZBrush locations follow each app's documented layout but should be verified on your machine.

## Adding a new host adapter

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
4. Add the id to the `host` / `appId` enums in `schema/tool.manifest.v1.json`.
5. Document targets in the table above.

`resolveTarget` must return an **absolute** path. A relative or `null` result means the target needs a host version; the hub then asks the user to pick one.

## Manual path overrides

**Settings → Host App Overrides** stores a path per host in `settings.json` (`hostOverrides.<id>`). It replaces auto-detection for that host.

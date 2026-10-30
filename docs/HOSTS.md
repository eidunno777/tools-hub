# Host Adapters

A **host adapter** is a small TypeScript module in `src/main/hosts/` that tells the
hub how to detect installed versions of a host application and where to put files
when installing a tool for it.

## Built-in adapters

| `id` | Display Name | Detected versions |
|---|---|---|
| `aftereffects` | After Effects | Windows registry + `%ProgramFiles%\Adobe\Adobe After Effects *` |
| `cinema4d` | Cinema 4D | `%ProgramFiles%\Maxon Cinema 4D *` / `/Applications/Maxon Cinema 4D *` |
| `houdini` | Houdini | `~/Documents/houdini*` (user prefs) |
| `photoshop` | Photoshop | `%ProgramFiles%\Adobe\Adobe Photoshop *` / `/Applications/Adobe Photoshop *` |
| `illustrator` | Illustrator | `%ProgramFiles%\Adobe\Adobe Illustrator *` / `/Applications/Adobe Illustrator *` |
| `blender` | Blender | `%ProgramFiles%\Blender Foundation\Blender *` / `/Applications/Blender.app` |
| `figma` | Figma | not version-detected — tools open in the browser |
| `os` | OS | no host version; tools go to system / user paths |

## Adding a new host adapter

1. Create `src/main/hosts/<id>.ts` and implement the `HostAdapter` interface:

```ts
import type { HostAdapter, HostInstall } from './types'

export const myAppAdapter: HostAdapter = {
  id: 'myapp',
  displayName: 'My App',

  async detect(): Promise<HostInstall[]> {
    // Return one entry per installed version you find.
    // Each entry must have at minimum: version, installPath, prefsPath.
    return []
  },

  targets: {
    // Map target name → function that returns the install directory
    // given a detected version's HostInstall record.
    plugins: (i) => `${i.prefsPath}/plugins`,
    scripts: (i) => `${i.prefsPath}/scripts`,
  },

  // Optional: run after a successful install
  async postInstall(target: string, install: HostInstall): Promise<void> {
    // e.g. set a registry key, update a config file
  },
}
```

2. Register it in `src/main/hosts/registry.ts`:

```ts
import { myAppAdapter } from './myapp'

export const hostAdapters: HostAdapter[] = [
  // ... existing adapters ...
  myAppAdapter,
]
```

3. Add display labels to `src/renderer/src/components/SettingsPanel.tsx`
   (`HOST_LABELS` map) so the manual override UI shows a friendly name.

4. Add a matching entry to `src/shared/hub.config.ts`'s `defaultSourcePaths`
   (optional) and to `docs/MANIFEST.md`'s category / appId tables.

## `HostAdapter` interface

```ts
interface HostInstall {
  version: string       // e.g. '2024.3'
  installPath: string   // application install directory
  prefsPath: string     // user preferences / documents directory
}

interface HostAdapter {
  id: string
  displayName: string
  detect(): Promise<HostInstall[]>
  targets: Record<string, (install: HostInstall) => string>
  postInstall?(target: string, install: HostInstall): Promise<void>
  preUninstall?(target: string, install: HostInstall): Promise<void>
}
```

## Manual path overrides

Users can override the auto-detected install path for any host adapter in
**Settings → Host App Overrides**. The override is stored in
`userData/settings.json` under `hostOverrides.<adapterId>` and is merged into
the adapter's detection results at scan time.

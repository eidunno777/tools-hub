# EWL Tools Manager

Electron app that installs and updates the EWL design-and-motion tool suite from a shared Google Drive.

## How it works

**Tools** are discovered automatically from the shared Drive folder at runtime:

| Source | What it contains | How it stays fresh |
|---|---|---|
| `G:\My Drive\Tools\EWL-Tools-Manager\` | Tool files + `tool.manifest.json` per tool | Each tool repo's `scripts/sync-to-drive.sh` post-commit hook |
| Drive root `categories.json` | Category definitions (id, name, icon, color) | Edit the file directly on Drive |
| `catalog.json` (bundled in app) | `toolsBasePath` + offline category fallback only | Committed here; no tool list |

On launch the app loads from a disk cache (`userData/catalog-cache.json`) for instant display, then runs a background Drive scan (30s timeout) that replaces the tool list and updates the cache. A periodic rescan runs every 5 minutes. Deleted tools disappear after the next scan.

Adding a new tool: drop a `tool.manifest.json` into its folder on Drive — it appears on all machines automatically, with no rebuild.

Adding a new category: add an entry to `categories.json` on Drive root — it propagates on next scan.

## Self-update

The app checks [`eidunno777/ewl-tools-releases`](https://github.com/eidunno777/ewl-tools-releases) for a newer release on launch and every few hours. When one is found, an "Update available" banner appears at the top of the window.

- **Windows**: clicking Update downloads the NSIS installer and launches it, then quits the app.
- **Mac**: clicking Download opens the DMG — drag to Applications and relaunch.

### Cutting a release

1. Bump the version:
   ```bash
   npm version patch   # or minor / major
   git push --follow-tags
   ```
2. GitHub Actions builds Windows (`.exe`) and macOS (`.dmg`) and publishes them as a release in `ewl-tools-releases`.
3. Running installs see the banner on next launch.

### First-time setup (one-time, per repo)

1. Create the public repo `eidunno777/ewl-tools-releases` (only needs a README).
2. Create a fine-grained PAT scoped to that repo with **Contents: read and write**.
3. Add it as the `RELEASES_TOKEN` secret in this (`ewl-tools`) repo's Settings → Secrets.

## Develop

```bash
npm install
npm run dev
```

## Build locally

```bash
npm run build
```

Outputs an NSIS installer (Windows) and a DMG (Mac) under `dist/`.

## Tool manifest fields

Key fields in each tool's `tool.manifest.json`:

| Field | Purpose |
|---|---|
| `id` | Unique identifier |
| `toolType` | Install strategy (`jsx_script`, `houdini_package`, `bundle`, etc.) |
| `localSourcePath` | Relative path under the Drive base |
| `minManagerVersion` | Minimum app version required to install (shows upgrade CTA if too old) |
| `requiresAppVersion` | If true, shows per-app-version install pills |

# EWL Tools Manager

Electron app that installs/updates the EWL design-and-motion tool suite from a shared Google Drive.

## What it does

- Reads `catalog.json` (bundled in the app) and the per-tool `tool.manifest.json` files mirrored to the Drive base (`G:\My Drive\Tools\EWL-Tools-Manager\` on Windows).
- Renders one card per tool, grouped by category (After Effects, Cinema 4D, Figma, OS Tools).
- On install, dispatches to a per-tool install strategy under `src/main/services/install-strategies/` (ae-template, bundle, c4d-plugin, cep-extension, figma-plugin, jsx-script, os-tool).
- The Drive contents are kept fresh by each tool repo's post-commit `scripts/sync-to-drive.sh` hook.

## Develop

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

Outputs an NSIS installer (Windows) and a DMG (Mac) under `dist/`.

# Tools Hub

Electron app that installs and updates creative tools (After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner, Figma, OS tools) from one or more tool sources.

## Quick start

```bash
npm install
npm run dev        # run the app
npm test           # vitest
npm run typecheck
npm run build      # installer -> dist/
```

On first launch an onboarding wizard asks for your tools folder. Manage sources any time under **Settings**.

## Concepts

| Concept | Summary |
|---|---|
| **Source** | Where tools come from: a **folder** (Drive/Dropbox/NAS/local) or a **GitHub** repo. Many at once. Each has a trust level. |
| **Tool** | A folder with `tool.manifest.json` + files. Discovered by scanning ≤2 levels deep. |
| **Host adapter** | `src/main/hosts/*` — detects installed apps/versions and resolves install paths. |
| **Install ledger** | `userData/installs.json` — records installed versions; drives update detection and uninstall. |
| **Settings** | `userData/settings.json` — sources, host path overrides. |
| **Branding** | `src/shared/hub.config.ts` (+ `package.json` `appId`/`productName`, `logo/`). |

Scans load from a cache first, then rescan in the background (30s timeout, every 5 min).

## Trust

GitHub sources default to **untrusted**; folder sources to **trusted**. Installing `os_tool`/`bundle` tools from an untrusted source asks for confirmation. Toggle with the shield icon in Settings.

## Docs

- [**For artists** (what it is, settings, making tools with AI)](docs/FOR-ARTISTS.md)
- [Creating a tool](docs/CREATING-TOOLS.md)
- [Manifest reference](docs/MANIFEST.md) · [JSON Schema](schema/tool.manifest.v1.json)
- [Sources](docs/SOURCES.md)
- [Host adapters](docs/HOSTS.md)

## Releases & self-update

The app checks [`eidunno777/tools-hub-releases`](https://github.com/eidunno777/tools-hub-releases) on launch. Cut a release with:

```bash
npm version patch
git push --follow-tags
```

`release.yml` builds the Windows `.exe` and macOS `.dmg` and publishes them (needs the `RELEASES_TOKEN` secret). `ci.yml` runs typecheck + tests on PRs.

## Notes

- Windows installer runs as the normal user (no admin prompt).
- Forking: edit `hub.config.ts`, `package.json` (`appId`, `productName`), and `logo/`.

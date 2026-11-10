# Tools Hub

A free desktop app for creative artists and teams to **install, update, author and share tools** across their creative apps. It runs on macOS and Windows, with no accounts and no servers.

Supports After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner, Figma, and plain OS scripts.

- **Install & update** tools from a shared folder (Google Drive, Dropbox, OneDrive, iCloud, a NAS or any local folder) or a GitHub repo.
- **Make tools** in a private Workspace. Pick a host app and tool type, and the hub writes the manifest and starter files.
- **Publish** with one click. The hub bumps the version and copies the tool to your shared folder. Teammates see an *Update* badge.
- **Bring your own tools**: drag a folder, file or zip onto the window and the hub works out what it is.
- **AI-friendly**: your Workspace explains itself to Cursor, Claude Code, Codex and others, and there's a built-in MCP server.

## Install

Download the latest build from [Releases](https://github.com/eidunno777/tools-hub/releases/latest). Builds are free and **not code-signed**, so each OS asks you to confirm once.

### Windows

1. Run `tools-hub-x.y.z-win-x64.exe`. It installs for your user only and needs no admin rights.
2. If SmartScreen says *Windows protected your PC*, click **More info**, then **Run anyway**.

### macOS

1. Open the `.dmg` for your Mac (`mac-arm64` for Apple Silicon, `mac-x64` for Intel) and drag **Tools Hub** to Applications.
2. Open it once. macOS will refuse. Go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway** next to *Tools Hub*. On macOS 15 and later, right-click → Open no longer works.
3. Or run this once in Terminal instead:
   ```bash
   xattr -dr com.apple.quarantine "/Applications/Tools Hub.app"
   ```

After this first launch, in-app updates install without prompts. Tools the hub installs are never quarantined, so scripts and plugins run on macOS without Gatekeeper warnings.

## Getting started

1. **First launch**: the onboarding wizard asks whether you make tools and where to keep your Workspace. It also asks which shared folder to use. Every setting can be changed later under **Settings**.
2. **Install**: tools from your sources appear as cards. Click **Install**. Only hosts that are detected on your machine can be targeted.
3. **Make a tool**: click **New tool**, pick the host app and type, then name it. Edit the files and press **Install** to test live in the host (workspace tools are linked, so edits show up immediately).
4. **Publish**: click **Publish** on a draft. Pick *patch*, *minor* or *major*. The tool lands in your shared folder.
5. **Share**: teammates add the same shared folder as a source.

## Concepts

| Concept | Summary |
|---|---|
| **Source** | Where tools come from: a **folder**, a **GitHub** repo, or your **workspace**. You can have many. Each has a trust level. |
| **Workspace** | Your private folder of tools being authored. Tools show a *Draft* badge and a Publish button. Git is optional. |
| **Tool** | A folder with `tool.manifest.json` plus its files. Found by scanning up to 2 levels deep. |
| **Host adapter** | `src/main/hosts/*` detects installed apps and versions, and resolves install paths. |
| **Install ledger** | `userData/installs.json` records installed versions. It drives update detection and uninstall. |
| **Settings** | `userData/settings.json` holds sources, workspace, and host path overrides. |

## Trust

GitHub sources and newly added shared folders default to **untrusted**. Installing `os_tool` or `bundle` tools from an untrusted source asks for confirmation and shows the script it will run. Your own Workspace is trusted. Toggle with the shield icon in Settings.

## Docs

- [Creating a tool](docs/CREATING-TOOLS.md)
- [Making tools with AI](docs/AI-TOOL-SPEC.md)
- [Manifest reference](docs/MANIFEST.md) · [JSON Schema](schema/tool.manifest.v1.json)
- [Sources](docs/SOURCES.md)
- [Host adapters](docs/HOSTS.md)
- [Installing (unsigned builds)](docs/INSTALL.md)
- [Keeping your workspace in git](docs/GIT-RECIPE.md)
- [For artists](docs/FOR-ARTISTS.md)

## Develop

```bash
npm install
npm run dev        # run the app
npm test           # vitest
npm run typecheck
npm run build      # installer -> dist/
```

Branding and release settings live in `src/shared/hub.config.ts`, plus `package.json` (`appId`, `productName`) and `logo/`. To fork, change those.

## Releases & self-update

The app checks the releases repo on launch. Cut a release with:

```bash
npm version patch
git push --follow-tags
```

`release.yml` builds the Windows `.exe` and the macOS `.dmg` and `.zip` and publishes them with checksums. `ci.yml` runs typecheck and tests on PRs.

## License

[MIT](LICENSE)

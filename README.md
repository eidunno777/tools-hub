# Tools Hub

A free desktop app with **one workflow to create, install, update and share tools for all your creative apps**, across your machines and your team, built for AI authoring. It runs on macOS and Windows, with no accounts and no servers.

Supports After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner, Nuke, Figma, and plain OS scripts. Add any other app yourself under **Settings → Host Apps**, with no code.

- **Install & update** tools from a shared folder (Google Drive, Dropbox, OneDrive, iCloud, a NAS or any local folder) or a GitHub repo.
- **Make tools** in a private Workspace, two ways: **New tool** (copy a prompt into any AI), or a **connected AI agent** (MCP plus the `new-hub-tool` skill) that you just ask.
- **Edit tools** from the card: click the pencil or right-click → **Edit with AI**. Drop a chatbot's result back onto the window to **Replace** the tool.
- **Undo and remove**: every AI edit and Replace saves a snapshot (last 5), so **Revert to Previous Version** is one click. **Delete Tool…** uninstalls a tool everywhere and moves its folder to the Trash.
- **Publish** with one click. The hub bumps the version and copies the tool to your shared folder. Teammates see an *Update* badge, and **Update all** installs every pending update at once.
- **Bring your own tools**: drag folders, files or zips onto the window (or **Add existing tools…**) and the hub works out what each one is. Review them together, package a folder of scripts as one tool or split it, and either copy them into your Workspace or keep them where they are. If one matches a tool you already have, it offers to update that tool. Agents can do the same with `scan_folder` and `import_tools`.
- **AI-friendly**: your Workspace explains itself to Cursor, Claude Code, Codex and others. **Settings → AI Agents** connects Cursor, Claude Desktop, Claude Code and Codex in one click, checks the connection, and installs the skill.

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
2. **Install**: tools from your sources appear as cards, grouped by app in the sidebar (hover it to expand). Click **Install**. Only hosts that are detected on your machine can be targeted.
3. **Make a tool**: click **+ → New tool**, pick the host app and type, name it, and click **Copy prompt** for any AI. Or connect an agent under **Settings → AI Agents** and just ask it. Workspace tools are live-linked, so edits show up in the host immediately.
4. **Edit a tool**: click the pencil on a card (or right-click → **Edit with AI**), say what should change and paste the prompt. For a tool from a shared folder, **Copy & edit** makes your own copy first.
5. **Publish**: click **Publish** on a draft. Pick *patch*, *minor* or *major*. The tool lands in your shared folder.
6. **Share**: teammates add the same shared folder as a source.

## Concepts

| Concept | Summary |
|---|---|
| **Source** | Where tools come from: a **folder**, a **GitHub** repo, or your **workspace**. You can have many. Each has a trust level. |
| **Workspace** | Your private folder of tools being authored. Tools show a *Draft* badge and a Publish button. Git is optional. |
| **Tool** | A folder with `tool.manifest.json` plus its files. Found by scanning up to 2 levels deep. |
| **Host adapter** | `src/main/hosts/*` detects installed apps and versions, and resolves install paths. |
| **Custom host** | A `hosts/<id>.json` file (workspace, trusted shared folder, or this computer) that adds an app without code. |
| **MCP server** | Lets a connected AI agent list apps, create, edit, validate, install and publish tools (publishing asks you first). |
| **Install ledger** | `userData/installs.json` records installed versions. It drives update detection and uninstall. |
| **Settings** | `userData/settings.json` holds sources, workspace, and host path overrides. Sections: Tool Sources, Host Apps, AI Agents. |

## Trust

GitHub sources and newly added shared folders default to **untrusted**. Installing `os_tool` or `bundle` tools from an untrusted source asks for confirmation and shows the script it will run. Your own Workspace is trusted. Toggle with the shield icon in Settings. Installer scripts that run unattended (a new Workspace tool or an agent's install) show a preview and ask first, and host definitions that target Startup or system folders are rejected.

## Docs

- [Creating a tool](docs/CREATING-TOOLS.md) · [AI agent tools (MCP)](docs/AGENT-TOOLS.md)
- [Making tools with AI](docs/AI-TOOL-SPEC.md)
- [Manifest reference](docs/MANIFEST.md) · [JSON Schema](schema/tool.manifest.v1.json)
- [Sources](docs/SOURCES.md)
- [Host adapters and custom hosts](docs/HOSTS.md) · [Host JSON Schema](schema/host.manifest.v1.json)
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

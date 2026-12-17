# Tools Hub for Artists

Tools Hub keeps your custom scripts, plugins and presets in one place, installs them in the right folder for each app, and shares them with your team.

**In this guide:** [Get started](#get-started) · [Bring existing tools](#bring-your-existing-tools) · [Make a tool](#make-a-tool-two-ways-in) · [Edit a tool](#edit-a-tool) · [Publish and share](#publish-and-share) · [Add another app](#add-an-app-tools-hub-doesnt-know) · [Settings and safety](#settings-and-safety)

## Get started

On first launch, pick what brings you here:

- **Install tools my team shares:** choose the shared folder (Google Drive, Dropbox, a network drive).
- **Bring in tools I already have:** pick the folders they live in. See [Bring your existing tools](#bring-your-existing-tools).
- **Make my own tools with AI:** confirm your Workspace folder and connect your AI app.
- **Both.**

Your installed apps are found automatically. You can skip setup. Nothing changes until you make a tool or drop files on the window.

A **Get started** card lists what is left and ticks items off on its own. Close it with **x**, or re-run setup from **Settings → Re-run setup**.

## Make a tool: two ways in

Both give you a tool folder in your Workspace, installed in your app as a live draft.

| | How | Best for |
|---|---|---|
| **New tool** | **+ → New tool**, pick the app, describe the tool, **Copy prompt**, paste into any AI. | ChatGPT, Gemini, or any AI you can't connect |
| **Connected agent** | **Settings → AI Agents → Connect**, then ask: "Make an After Effects script that…" | Everyday work with Cursor, Claude or Codex |

**Using a chatbot?** Drop the zip or files it gives you onto the Tools Hub window. Small mistakes are fixed for you.

## Bring your existing tools

Already have scripts or plugins on your computer? Use **Add existing tools…** in the **+** menu, pick **Bring in tools I already have** during setup, or just drag folders, files or zips onto the window.

1. Tools Hub reads everything you drop and shows one row per tool. Badges tell you if a tool is **Already installed** in an app, **Updates** a tool you already have, or **Has manifest** (made for Tools Hub).
2. A folder of loose scripts becomes **one tool** by default. Switch the row to **Split** to get one tool per script.
3. Choose where they go:
   - **Copy into my workspace** (default): your originals are never touched.
   - **Keep where they are**: Tools Hub adds its small manifest file next to your files (loose files move into their own folder) and watches that folder. It asks before running installers from it.
4. Click **Add**. Nothing is installed until you click **Install** on a card. If a script is already in the app, you are warned first, and Install turns it into a live link.

Tools in a folder Tools Hub watches but cannot recognise yet appear under **Needs setup**. **Generate all** shows exactly which manifests it will create and which files will move, and only runs after you confirm. **Ignore** hides an item for good without deleting anything.

Using an AI agent? Say "bring in the tools in `D:\Scripts`" and it will scan the folder and import it for you.

## Connect your AI agent (MCP and skill)

1. Open **Settings → AI Agents**.
2. Click **Connect** next to Cursor, Claude or Codex, or **Connect all**.
3. Restart the app if the row says so.
4. Wait for **Ready**.

Your agent can then create, check, edit and install tools. **Publishing always asks you first.** Codex works in project threads, not ChatGPT chats. For any other MCP app, use **Copy config for other apps**.

Connecting also adds the `new-hub-tool` skill, so you can ask in plain language from any project.

Building your own agent workflow? See [AGENT-TOOLS.md](AGENT-TOOLS.md).

## Edit a tool

Hover a tool's card and click the **pencil**, or right-click it and choose **Edit with AI**. Describe the change, then:

- **Connected agent:** just say it ("fix the crash in Scan Missing").
- **Any other AI:** click **Copy prompt**, paste it, then drop the result onto Tools Hub and choose **Replace**.
- **Tool from a shared folder:** click **Copy & edit** first. You get your own copy, and the original stays untouched until you publish.

**Undo:** every AI edit saves a snapshot first. Right-click → **Revert to Previous Version**.
**Remove:** right-click → **Delete Tool…**. It confirms first and leaves published copies alone.

## Publish and share

1. Click **Publish** and choose Patch, Minor or Major. Tools Hub sets the version for you.
2. Put your tools folder somewhere shared (Google Drive, Dropbox, a network drive, or a GitHub repo).
3. Teammates add it under **Settings → Tool Sources**.

When you publish a new version, their cards show an **Update** button. **Update all** installs everything pending. Nothing installs by itself.

More on folders and GitHub: [SOURCES.md](SOURCES.md).

## Add an app Tools Hub doesn't know

**Settings → Host Apps → Add host app.** Enter the app's name, where tools go, and what kinds it takes. Or click **Copy AI prompt** and let your AI fill it in. Added apps work like built-in ones. Details: [HOSTS.md](HOSTS.md).

## Settings and safety

- **Tool Sources:** where tools come from. A green shield is trusted. Amber asks before running installers.
- **Host Apps:** your own apps, and folder overrides if an app isn't found.
- **AI Agents:** connect or disconnect Cursor, Claude and Codex.

Only add sources you trust. Installers can run code. Tools Hub shows the script and asks first when nobody clicked Install. A tool only shows as installed once its files are really in place.

## Need more?

[Creating a tool by hand](CREATING-TOOLS.md) · [Manifest reference](MANIFEST.md) · [Supported apps](HOSTS.md)

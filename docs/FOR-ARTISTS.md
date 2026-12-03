# Tools Hub for Artists

Two things in one:

1. **One structure for all your apps.** Scripts, plugins and presets for After Effects, Cinema 4D, Houdini, Photoshop, Blender and the rest live in one place. Click **Install**, and new versions show an **Update** button. Any app can be added.
2. **Built for AI authoring.** Describe a tool to any AI. It is installed for testing, then published so your team gets it on every machine.

## First run

The first time you open Tools Hub, a short setup asks what brings you here:

- **Install tools my team shares:** choose the shared folder (on Google Drive, Dropbox, a network drive...) your team uses.
- **Make my own tools with AI:** confirm your Workspace folder and connect your AI app (Cursor, Claude, Codex).
- **Both:** all of the above.

Apps installed on your machine are found automatically. **Skip for now** is always safe: nothing is changed, and your Workspace is created the first time you make a tool or drop files onto the window.

After setup, a **Get started** card at the top of the window lists what is left (add a folder, install a tool, connect AI, create a tool). Items tick off on their own. Close it with the **x**. To run setup again, use **Settings → Re-run setup**. Your sources and Workspace are kept.

## Make a tool: two ways in

Both end in the same place: a tool folder in your Workspace, installed into your app as a live-linked draft. Use whichever fits how you work. You can mix them.

| | How | Needs | Best for |
|---|---|---|---|
| **New tool** | Click **+ → New tool**, pick the app, describe the tool, click **Copy prompt**, paste it into any AI. | Nothing | Chatbots, or any AI you can't connect |
| **Connect your AI agent** | **Settings → AI Agents → Connect.** Then just ask: "Make an After Effects script that…" in any project. | A one-time connect | Daily work with an agent |

### New tool (copy the prompt)

The prompt already contains your Workspace location and the rules for that app, so any AI can produce a tool Tools Hub understands.

- **Chatbot (ChatGPT, Claude, Gemini…):** the AI replies with a zip or files. Drop them onto the Tools Hub window. The hub fixes small mistakes and installs it.
- **AI that writes files (Cursor, Claude Code, Codex):** it builds straight into the Workspace. Your Workspace explains itself to these tools with the `AGENTS.md` and `CLAUDE.md` files the hub keeps there.

### Connect your AI agent (MCP and skill)

1. Open **Settings → AI Agents**.
2. Click **Connect** next to Cursor, Claude Desktop, Claude Code or Codex (or **Connect all**).
3. Follow the restart note on the row. Claude Desktop is closed and reopened for you (it asks first).
4. The row shows **Ready** once Tools Hub starts correctly from that app.

Your agent can then read the spec, list your apps, create, validate, edit and install tools. **Publishing always asks you first** in Tools Hub. For other MCP apps, use **Copy config for other apps**. Codex works in project threads, not ChatGPT chats.

Connecting also installs the `new-hub-tool` skill for Cursor, Claude Code and Codex, so you can ask in plain language from any project without opening your Workspace. The hub keeps the skill up to date, and leaves a `new-hub-tool` skill you wrote yourself alone. Claude Desktop has no skills folder, so it relies on the built-in MCP instructions.

## Edit a tool

Hover a tool's card and click the **pencil**, or right-click it and choose **Edit with AI**. Say what should change and click **Copy prompt**. The prompt already points at that tool and its files.

- **Connected agent or skill:** just tell it what to fix ("fix the crash in Trim to Comp"). It opens and edits the tool.
- **AI that writes files:** paste the prompt. It edits the tool in place, and the change is live in your app.
- **Chatbot:** paste the prompt, then drop the AI's file or zip onto Tools Hub. It offers **Replace** and shows how many files changed. Files that aren't in the zip are kept, and the tool's id, version and `.env` never change.
- **Tool from a shared folder:** click **Copy & edit**. Tools Hub makes your own editable copy in your Workspace first, and reinstalls it as a live link. The shared original stays untouched until you publish.

When you're happy, click **Publish**.

### Undo and remove

Right-click a Workspace tool for two more options:

- **Revert to Previous Version:** every AI edit or **Replace** saves a snapshot first (the last 5 are kept), so a bad change is one click to undo. Reverting is itself undoable.
- **Delete Tool…:** removes the tool from every app it is installed in, then moves its Workspace folder to the Trash or Recycle Bin. It confirms first and shows what will be removed. A published copy in your shared folder is left alone. If any app can't be cleaned up, nothing is deleted and the hub tells you which one.

Connected agents can do the same (`revert_tool`, `uninstall_tool`, `delete_tool`), but removing anything always asks you to confirm in Tools Hub.

## Publish and share

Click **Publish**, then choose Patch, Minor or Major. Tools Hub bumps the version and copies the tool to your shared folder. You never edit version numbers by hand.

Put your tools folder on Google Drive, Dropbox or a network drive. Every teammate or computer adds that folder under **Settings → Tool Sources → Folder**, and sees an **Update** button when a new version appears. **Update all** in the header installs every pending update at once. You can also share via a **GitHub** repo.

Use the **search** box in the header to find a tool by name, and the sidebar to browse by app.

## Add an app Tools Hub doesn't know

Settings → **Host Apps → Add host app**. Tell it the app's name, where tools should go, and what kinds of tools it takes (scripts, plugins, presets…). Or click **Copy AI prompt** and let your AI set it up. Hosts you add show up in New tool, the sidebar and the AI prompt like built-in apps. Details: [HOSTS.md](HOSTS.md).

## Settings

- **Tool Sources:** where tools come from (**Folder** or **GitHub**). Shield: green = trusted, amber = asks before running installers. Toggle turns a source off; trash removes it (files stay).
- **Host Apps:** your own apps, and install-folder overrides if an app isn't found automatically.
- **AI Agents:** connect Cursor, Claude Desktop, Claude Code and Codex.
- **Rescan & Close:** reload after changes.

Only add sources you trust. Installers can run code on your machine. Tools Hub shows the script and asks before running installer scripts that nobody clicked for (a new Workspace tool or an agent's install). Tick **Always allow this tool** to skip the prompt until the script changes. Adding a host app through an agent also asks first, and folders such as Startup or system locations are refused.

A tool is shown as installed only when its files are actually in the app's folder. If a copy goes missing (for example a write to Program Files was denied), the card goes back to **Install** instead of claiming success.

More: [CREATING-TOOLS.md](CREATING-TOOLS.md) · [MANIFEST.md](MANIFEST.md)

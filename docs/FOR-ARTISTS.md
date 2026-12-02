# Tools Hub for Artists

Two things in one:

1. **An installer.** One app for all your scripts, plugins and presets. Click **Install** and files land in the right folder for After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner or Figma, plus any app you add yourself. New versions show an **Update** button.
2. **A pipeline for AI-built tools.** Describe a tool to any AI. Tools Hub knows where it goes, installs it for testing, and publishes it so your team gets it on every machine.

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

## Publish and share

Click **Publish**, then choose Patch, Minor or Major. Tools Hub bumps the version and copies the tool to your shared folder. You never edit version numbers by hand.

Put your tools folder on Google Drive, Dropbox or a network drive. Every teammate or computer adds that folder under **Settings → Tool Sources → Folder**, and sees an **Update** button when a new version appears. You can also share via a **GitHub** repo.

## Add an app Tools Hub doesn't know

Settings → **Host Apps → Add host app**. Tell it the app's name, where tools should go, and what kinds of tools it takes (scripts, plugins, presets…). Or click **Copy AI prompt** and let your AI set it up. Hosts you add show up in New tool, the sidebar and the AI prompt like built-in apps. Details: [HOSTS.md](HOSTS.md).

## Settings

- **Tool Sources:** where tools come from (**Folder** or **GitHub**). Shield: green = trusted, amber = asks before running installers. Toggle turns a source off; trash removes it (files stay).
- **Host Apps:** your own apps, and install-folder overrides if an app isn't found automatically.
- **AI Agents:** connect Cursor, Claude Desktop, Claude Code and Codex.
- **Rescan & Close:** reload after changes.

Only add sources you trust. Installers can run code on your machine.

More: [CREATING-TOOLS.md](CREATING-TOOLS.md) · [MANIFEST.md](MANIFEST.md)

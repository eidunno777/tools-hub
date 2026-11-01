# Tools Hub for Artists

Two things in one:

1. **An installer.** One app for all your scripts, plugins and presets. Click **Install** and files land in the right folder for After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, Unreal, Unity, Cavalry, Premiere, ZBrush, TouchDesigner or Figma. New versions show an **Update** button.
2. **A template for vibe-coding tools.** Describe a tool to the AI, and the **new-hub-tool skill** builds it and puts it in your shared tools folder. It shows up in the app, and your team gets it automatically, on any machine.

## Make a tool (the skill)

One-time setup: clone this repo and open it in Cursor. The skill lives in `.cursor/skills/new-hub-tool`. To use it in any project, copy that folder to `~/.cursor/skills/`.

Then, in Cursor chat, say what you want:

> Use new-hub-tool: an After Effects script that sets all selected layers to the comp's in/out points.

The AI will:
1. Find your tools folder (from the app's Settings).
2. Write the script in its own folder.
3. Write the `tool.manifest.json` that makes it installable.

Then open Tools Hub, press **Rescan**, and install it. Test it, and ask the AI for tweaks in plain language.

**To update a tool:** ask the AI to change it. The skill bumps the version, and everyone sees **Update**.

## Share it

Put your tools folder on Google Drive, Dropbox or a network drive. Every teammate or computer adds that folder under **Settings → Tool Sources → Folder**. That's it. You can also share via a **GitHub** repo.

## Settings

- **Tool Sources:** where tools come from (**Folder** or **GitHub**). Shield: green = trusted, amber = asks before running installers. Toggle turns a source off; trash removes it (files stay).
- **Host App Overrides:** only if an app isn't found automatically.
- **Rescan & Close:** reload after changes.

Only add sources you trust. Installers can run code on your machine.

More: [CREATING-TOOLS.md](CREATING-TOOLS.md) · [MANIFEST.md](MANIFEST.md)

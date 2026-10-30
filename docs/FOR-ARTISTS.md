# Tools Manager for Artists

## What it is

One small app that puts all your studio's scripts, plugins, presets and templates in one place. Click **Install** and it lands in the right folder for After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender, or Figma. When someone ships a new version, an **Update** button appears.

## Why it's worth using

- **No more "where does this file go?"** The manager knows each app's folders and your installed versions. It installs per app version, so AE 2024 and 2025 can both get the tool.
- **Everyone stays in sync.** Share one folder (Google Drive, Dropbox, a network drive) and the whole team gets the same tools and the same updates.
- **Updates are one click.** Fix a bug once, bump the version, and it reaches every machine.
- **Safe to try things.** Uninstall is one click, and the manager remembers what it installed.
- **Your own tools get a home.** Anything you make for yourself or the team shows up next to the rest, with a name, icon and description.

## Using it

1. **First launch:** pick your tools folder. If the studio shares one, choose that. If you're on your own, pick or create any folder.
2. **Browse:** tools are grouped by app. Cards show *Installed*, *Not installed* or *Update available*.
3. **Install:** click **Install**. If the tool targets a specific app, choose which version(s).
4. **Update or remove:** use the same card.

## Settings, in plain English

Open it from the gear icon.

- **Tool Sources** is where your tools come from.
  - **+ Folder** adds a folder on your computer or a synced drive.
  - **+ GitHub** adds an online library of tools. Use this for tools from outside your studio.
  - **Shield icon:** green means *I trust this source*. Amber means *ask me before running installers from here*. GitHub sources start amber. Flip it if you trust the source.
  - **Toggle:** turn a source off without deleting it.
  - **Trash:** remove it. Your files aren't touched.
- **Host App Overrides** is for when the manager can't find an app, for example a portable Blender or an unusual install location. Browse to the app's folder. Leave it as *auto-detect* otherwise.
- **Manifest Warnings** appears if a tool's description file has problems. It's mostly for whoever builds the tool.
- **Rescan & Close** reloads everything after you've changed settings.

## Making your own tool with AI ("vibe coding")

You don't need to be a developer. A tool is a script plus a small description file, and an AI assistant can write both.

### The workflow

1. **Describe the problem in your own words.** For example: *"An After Effects script that takes the selected layers and sets every one to the same in and out point as the comp."*
2. **Let the AI build it.** In Cursor (or ChatGPT/Claude), ask it to write the script for your app and explain how to run it. Test it by hand in your app until it does what you want. Ask for changes in plain language: *"also add a checkbox to skip locked layers."*
3. **Package it:**
   - In your tools folder, make a folder with the tool's name and put the script inside.
   - Ask the AI: *"Read docs/CREATING-TOOLS.md and docs/MANIFEST.md, then create the tool.manifest.json for this script."*
   - Or run `node scripts/create-hub-tool.mjs` and answer the questions.
4. **Check it appears.** Open the manager and press **Rescan**. Install it from its card.
5. **Share it.** If your folder is synced, your teammates see it automatically.
6. **Improve it later.** Change the script, raise the `version` number (1.0.0 to 1.0.1) in the manifest, and everyone gets an **Update** button.

### A prompt you can paste

> I'm an artist building a tool for **[After Effects / Cinema 4D / Houdini / ...]**. It should: **[what it does]**. Write the script. Then read `docs/MANIFEST.md` and create a valid `tool.manifest.json` for it in a folder named **[Tool Name]**. Keep the version at 1.0.0.

### Good habits

- Start with one small job and get it working before adding features.
- Keep a copy of the working version before asking the AI for big changes.
- Test on a throwaway project first.
- Only add GitHub sources and tools from people you trust, because installers can run code on your machine.

## Need more?

- Step-by-step tool creation: [CREATING-TOOLS.md](CREATING-TOOLS.md)
- Technical details: [MANIFEST.md](MANIFEST.md), [SOURCES.md](SOURCES.md), [HOSTS.md](HOSTS.md)

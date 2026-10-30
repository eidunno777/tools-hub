# Tools Manager for Artists

One app for all your studio's scripts, plugins and presets. Click **Install** and the files land in the right folder for After Effects, Cinema 4D, Houdini, Photoshop, Illustrator, Blender or Figma. When a new version ships, you get an **Update** button.

**Why use it**
- No more "where does this file go?"
- Everyone on the team gets the same tools and updates.
- Fixes ship once and reach every machine.
- Uninstall is one click.

## Settings

- **Tool Sources:** where tools come from. Add a **Folder** (Drive, Dropbox, local) or a **GitHub** library.
  - Shield: green = trusted. Amber = asks before running installers.
  - Toggle turns a source off. Trash removes it (your files stay).
- **Host App Overrides:** only needed if an app isn't found automatically.
- **Rescan & Close:** reload after changes.

## Make your own tool with AI

1. Describe the job: *"An After Effects script that sets all selected layers to the comp's in/out points."*
2. Have the AI write it, then test it in your app and ask for tweaks.
3. Put the script in a new folder inside your tools folder, then paste this to the AI:

   > Read `docs/MANIFEST.md` and create a valid `tool.manifest.json` for this script. Host: **[app]**. Version 1.0.0.

4. Press **Rescan** in the manager and install it. If your folder is shared, your team sees it too.
5. To update later: edit the script and raise `version` in the manifest (1.0.0 to 1.0.1).

Only add sources you trust. Installers can run code on your machine.

More: [CREATING-TOOLS.md](CREATING-TOOLS.md) · [MANIFEST.md](MANIFEST.md)

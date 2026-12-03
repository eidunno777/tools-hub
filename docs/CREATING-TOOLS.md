# Creating a Tool

A tool = a folder containing a `tool.manifest.json` plus the files to install. Put it inside any source folder the hub watches; it appears on the next scan (≤5 min, or hit refresh). No rebuild needed.

## 0. Easiest: let an AI build it

Two ways in, both producing the same tool folder in your Workspace (see [FOR-ARTISTS.md](FOR-ARTISTS.md) for the full walkthrough):

- **New tool:** click **+ → New tool**, then **Copy prompt** and paste it into any AI. Drop a chatbot's zip back onto the window.
- **Connected agent:** **Settings → AI Agents → Connect**. This sets up MCP and installs the `new-hub-tool` skill, so you can ask *"Make an After Effects script that…"* in any project and the agent creates, validates and installs it.

What a connected agent can do beyond create/validate/install:

- **Know the host.** `list_hosts` gives a short list (ids, kind keys, installed or not); `get_host` returns one app's scripting notes and doc links (e.g. ExtendScript is ES3, Blender add-on rules), and `get_spec` with `kind` returns a ready-to-copy manifest for one kind (plus installer conventions for `os-installer`). `list_tools` filters by `host`, `kind`, `location` and `query`, and lists a tool that is in both the workspace and a shared folder once.
- **Hand over files by path.** `get_workspace` returns the workspace folder and whether the hub can write to it. An agent that can write files writes the tool locally and passes the folder as `fromPath` to `create_tool` / `update_tool`, so nothing is re-typed. `create_tool` with only `manifest` makes a manifest-only scaffold. `.bat`/`.cmd` are always written with CRLF and `.sh` with LF.
- **Read, patch and verify.** `get_tool` returns sha256 per file (`listOnly: true` skips contents, `paths` filters) and `read_file` reads one file; `update_tool` takes `fromPath`, full `files` and/or `patches` (`{ path, find, replace }`, `find` must match exactly once). `verify_files` compares a tool with `{ path: sha256 }` or with a local folder (`fromPath`) and reports files that differ, are missing, or are left over.
- **Check the payload.** `validate_tool` lints `.jsx` for ES3 problems (`let`, arrow functions, template strings, classes, destructuring are errors; `const`, `Array.map`/`forEach`, `JSON`, trailing commas are warnings) and syntax-checks `.py`/`.pyp` when Python is installed. A Cinema 4D plugin still using the template id `1000001` gets a warning: register a unique id at Maxon's developer site (Plugin Cafe) before sharing. Installer tools are checked too: `platformInstaller` paths must exist (matching case) with the right type, `.bat` should be CRLF and `.sh` LF (`fix: true` converts them), and files a script names next to itself (`%~dp0...`, `$(dirname "$0")/...`) must exist.
- **Run it.** `test_tool` runs Houdini (`hython`), Blender (`--background`) and Cinema 4D (`c4dpy`) tools headless and returns output and tracebacks, or says why it cannot.
- **Undo.** `update_tool` snapshots the tool first (last 5 kept in the app data folder under `snapshots/<id>/`). `revert_tool` restores the latest one and is itself undoable; `revert_tool` with `list: true` shows the history.
- **Remove.** `uninstall_tool` removes a tool from every app it is installed in; `delete_tool` also moves the workspace folder to the Trash/Recycle Bin (published copies are left alone). Both need the user to confirm in Tools Hub, so only call them when the user asked. The same actions are in a tool's right-click menu (**Delete Tool...**, **Revert to Previous Version**).
- **Approvals.** Tools Hub asks before an unattended install runs installer scripts (`os_tool`, `bundle`) and before `create_host` saves a new app. Host folders pointing at startup or system locations are rejected.
- **Status.** `get_install_status` and `list_tools` report whether a tool is installed, where, its version and whether an update is available (needs Tools Hub running).

The steps below are the manual route.

## 1. Scaffold

```bash
node scripts/create-hub-tool.mjs "<source-folder>/My Tool"
```

Answer the prompts (type, name, id, version, category, detection).

## 2. Layout

```
<source root>/
  My Tool/
    tool.manifest.json
    MyTool.jsx            <- files to install
```

The scanner looks at most 2 levels below the source root.

## 3. Minimal manifest

```json
{
  "id": "my-tool",
  "name": "My Tool",
  "description": "What it does.",
  "category": "ae",
  "toolType": "jsx_script",
  "version": "1.0.0",
  "author": "You",
  "downloadUrl": "https://example.com/unused-for-local.zip",
  "icon": "🛠",
  "localSourcePath": "My Tool",
  "installDetection": { "method": "file_exists", "relativePath": "MyTool.jsx" }
}
```

- `id`: kebab-case, permanent.
- `version`: semver. **Bump it to push an update** — the hub compares against its install ledger.
- `localSourcePath`: folder (relative to the source root) holding the files.

## 4. Pick a `toolType`

| Type | Installs to |
|---|---|
| `jsx_script` | After Effects Scripts (or ScriptUI Panels with `isScriptUIPanel: true`) |
| `cep_extension` | AE CEP extensions |
| `ae_preset` / `ae_template` / `ae_plugin` | AE presets / templates / plug-ins |
| `c4d_plugin` / `c4d_script` | Cinema 4D plugins / scripts |
| `houdini_package` | Houdini `packages/` |
| `figma_plugin` | Opens `openUrl` in the browser |
| `os_tool` | Runs `platformInstaller` (`bat`/`ps1`/`exe` on Windows, `sh` on Mac) |
| `bundle` | Copies a full tree to `installRoot`, with `postInstall`/`preUninstall` scripts |

Full field reference: [MANIFEST.md](MANIFEST.md). Invalid manifests still load but show up under **Settings → Manifest Warnings**.

## 5. Update workflow

**Workspace tools (recommended).** Click the pencil on the tool's card, or right-click → **Edit with AI**, describe the change and paste the prompt into your AI. Workspace tools are live-linked, so edits show up in the host app without reinstalling. Then click **Publish** and choose Patch, Minor or Major. The hub bumps `version` for you. For a tool that came from a shared folder, use **Copy & edit** first. Do not bump `version` by hand, and do not ask an AI to.

**Hand-managed source folders.** If you maintain a source folder yourself:

1. Edit the files.
2. Bump `version` in `tool.manifest.json`.
3. Sync to the source folder (Drive hook on commit, or copy manually).
4. Users see an update badge on next scan.

## 6. Sharing

- **Personal/team folder:** share the synced folder; others add it under **Settings → Sources**.
- **GitHub repo:** publish manifests/release assets and add it as a GitHub source (untrusted by default; installs of `os_tool`/`bundle` prompt first).
- Optional `hub.json` at a source root defines its name and categories.

See [SOURCES.md](SOURCES.md) and [HOSTS.md](HOSTS.md) (adding support for a new host app).

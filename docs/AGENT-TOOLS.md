# For AI agents and developers: Tools Hub MCP tools

This page is a reference for agents and people wiring up their own workflow. Artists can skip it: see [FOR-ARTISTS.md](FOR-ARTISTS.md).

Connect with **Settings → AI Agents → Connect**. The tool format an agent follows is in [AI-TOOL-SPEC.md](AI-TOOL-SPEC.md).

## Tools at a glance

| Goal | Tools |
|---|---|
| Learn the setup | `get_workspace`, `list_hosts`, `get_host`, `get_spec` (with `kind` for a ready manifest) |
| Find tools | `list_tools` (filter by `host`, `kind`, `location`, `query`), `get_tool`, `read_file`, `get_install_status` |
| Create and change | `create_tool`, `update_tool`, `verify_files` |
| Bring in existing tools | `scan_folder` (read-only), `import_tools` |
| Check and run | `validate_tool`, `test_tool` |
| Install and undo | `dev_install`, `revert_tool`, `uninstall_tool`, `delete_tool` |
| Share | `publish_tool` (asks the user first) |
| Add an app | `find_app`, `check_paths`, `create_host`, `validate_host` |

## Details

- **Hosts.** `list_hosts` is a short list (ids, kinds, installed or not). `get_host` returns one app's scripting notes (for example ExtendScript is ES3). `get_spec` with `kind` returns a manifest ready to copy.
- **Files by path.** An agent that can write files writes the tool locally and passes the folder as `fromPath` to `create_tool` or `update_tool`. `create_tool` with only `manifest` makes a scaffold. `.bat`/`.cmd` are written with CRLF, `.sh` with LF.
- **Read and patch.** `get_tool` returns a sha256 per file (`listOnly: true` skips contents, `paths` filters). `update_tool` takes `fromPath`, full `files` and/or `patches` (`{ path, find, replace }`, where `find` must match exactly once). `verify_files` reports files that differ, are missing, or are left over.
- **Existing tools.** `scan_folder` takes an absolute `path` and returns one entry per tool (`kind`, `confidence`, `reasons`, `files`, `alreadyManaged`, `needsKind`). A folder of 2+ loose scripts is one package (`mode: "package"`) with `split` listing the scripts it could become. `import_tools` takes `paths` (up to 50) and returns `added`, `skipped` and `errors`. `placement: "copy"` (default) copies into the workspace and never touches the originals. `placement: "in-place"` writes manifests where the files are, only inside the workspace or a shared folder the user already added (it cannot register new folders), and moves loose files into their own folder. `mode: "split"` makes one tool per script. `kindKey` forces a kind for unrecognised items and turns the split offer off. Nothing is installed; `dev_install` replaces a copy already in the host app with a live link, so tell the user first.
- **Validation.** `validate_tool` lints `.jsx` for ES3 problems (`let`, arrow functions, template strings, classes and destructuring are errors) and syntax-checks `.py`/`.pyp` when Python is installed. A Cinema 4D plugin still using the template id `1000001` gets a warning. Installer tools are checked too: `platformInstaller` paths must exist with the right type, `.bat` should be CRLF and `.sh` LF (`fix: true` converts them).
- **Running.** `test_tool` runs Houdini (`hython`), Blender (`--background`) and Cinema 4D (`c4dpy`) tools headless and returns output or tracebacks.
- **Undo.** `update_tool` snapshots first (last 5 kept). `revert_tool` restores the latest, and `list: true` shows history.
- **Removal.** `uninstall_tool` and `delete_tool` need the user to confirm in Tools Hub. Only call them when asked. Published copies are never deleted.
- **Approvals.** Tools Hub asks before unattended installs run installer scripts (`os_tool`, `bundle`) and before `create_host` saves a new app. Startup and system folders are rejected.
- **Status.** `get_install_status` and `list_tools` report installed state, location, version and available updates. Tools Hub must be running.

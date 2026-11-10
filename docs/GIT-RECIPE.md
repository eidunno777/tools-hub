# Keeping your workspace in git (optional)

Tools Hub doesn't need git. Your workspace is a plain folder; **Publish** copies a tool to the shared folder and bumps its version. If you want history, backups or collaboration on top of that, git works alongside it.

## One repo for the whole workspace

```bash
cd "<your workspace folder>"
git init
git add .
git commit -m "Initial tools"
```

The hub ignores `.git`, `node_modules`, `.env*` and editor folders when publishing, so none of it reaches the shared folder.

Suggested `.gitignore`:

```
.DS_Store
Thumbs.db
node_modules/
.env*
```

Hub-generated files (`AGENTS.md`, `CLAUDE.md`, `.cursor/`, `.claude/`, `tool.manifest.schema.json`, `_examples/`) are safe to commit or ignore. Tools Hub rewrites them when they are out of date.

## One repo per tool

```bash
cd "<workspace>/My Tool"
git init
git remote add origin git@github.com:you/my-tool.git
git add . && git commit -m "My tool" && git push -u origin main
```

Teammates can then add the repo as a **GitHub source** in Settings instead of (or as well as) using a shared folder.

## Typical flow

1. Edit in the workspace. The tool is live-linked into the host app after **Install**.
2. Commit when you like (`git commit`).
3. Click **Publish** in Tools Hub to push a new version to the shared folder.

Publishing never runs git, and git never touches the shared folder, so the two can't conflict. If a teammate published a newer version, Publish stops and offers **Pull into workspace**; commit or stash first if you track the workspace with git, because pulling overwrites files.

## Replaces the old template

The earlier `ewl-tool-template` (git hooks that mirrored commits into a synced folder, per-machine `.drive-sync.config`, Git Bash required) is retired. Everything it did is built into the hub: the ignore list, the copy step and the version bump.

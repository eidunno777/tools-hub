# Tool Sources

A **source** is where Tools Hub finds tools. Add one under **Settings → Tool Sources**.

## Two kinds

| | What it is | Good for |
|---|---|---|
| **Folder** | A folder on your computer, Google Drive, Dropbox, OneDrive or a network drive | Your own library and small teams |
| **GitHub** | A public or private GitHub repo | Teams already on GitHub, open sharing |

### Folder

Tools Hub looks up to two levels deep for `tool.manifest.json` files. Each tool lives in its own folder.

```
My Tools/
  hub.json               <- optional: names the source
  Scan Missing/
    tool.manifest.json
    ScanMissing.jsx
  Smart Scatter/
    tool.manifest.json
    houdini/
```

#### Folders without manifests

A folder source can hold plain scripts and plugins with no `tool.manifest.json`. They are not tools yet: they appear under **Needs setup** in Settings, where Tools Hub can write the manifest in place (loose files move into their own folder first) or split a folder of scripts into one tool each. **Generate all** previews every change and asks before writing. Use **Ignore** to add an item to the source's `.hubignore`.

A manifest is never written at the source folder itself: the source root is the whole library, not one tool.

`hub.json` is optional:

```json
{
  "name": "My Team Tools",
  "categories": [
    { "id": "ae", "name": "After Effects", "icon": "🎬", "color": "#9b59b6" }
  ]
}
```

### GitHub

The repo needs a `catalog.json` with a `tools` array, or individual `tool.manifest.json` files. Release assets are downloaded when you install and refreshed when a new version appears. For private repos or rate limits, add a GitHub token in Settings.

## Trust

The shield on each source controls how installers run.

| Shield | Meaning |
|---|---|
| Green (trusted) | Tools install without extra prompts. |
| Amber (untrusted) | Tools that run installer scripts (`os_tool`, `bundle`) ask first. |

Folders you add under **Settings → Tool Sources** are trusted. GitHub repos start untrusted. Folders Tools Hub registers for you when you import with **Keep where they are** also start untrusted, because you never reviewed their installers. You can change any of them at any time.

## Team sharing

1. Make a folder on a shared drive and publish tools into it (**Publish** does this for you).
2. Each teammate adds the folder under **Settings → Tool Sources**.
3. When you publish a new version, their cards show **Update**. Nothing installs until they click.

With GitHub: put the tool manifests in a repo, attach release files, and teammates add the repo as a GitHub source.

---

## For developers: custom source types

Implement `ToolSourceService` from `src/main/sources/types.ts` and register it in `buildSource` in `src/main/sources/source-registry.ts`.

```ts
interface ToolSourceService {
  readonly id: string
  readonly label: string
  readonly trust: 'trusted' | 'untrusted'

  list(): Promise<ToolManifest[]>
  fetch(tool: ToolManifest): Promise<string | null>   // returns local path
  categories?(): Promise<CategoryInfo[]>
}
```

Settings are stored in `userData/settings.json`. Downloaded assets are cached in `userData/cache/`.

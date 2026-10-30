# Tool Sources

A **source** is where the hub discovers and downloads tools. Sources are
configured in **Settings → Sources** and persisted in
`userData/settings.json`.

## Source types

### Folder source (`type: "folder"`)

Points at a local directory that may be a cloud-synced folder (Google Drive,
Dropbox, OneDrive) or a mounted network share.

The hub scans up to two levels deep for `tool.manifest.json` files. Each
tool's sub-directory is its own self-contained tool package.

**Recommended layout:**

```
My Tools/
  hub.json               ← optional source metadata
  Cool AE Script/
    tool.manifest.json
    CoolAEScript.jsx
  Houdini Package/
    tool.manifest.json
    houdini/
      ...
```

**`hub.json`** (optional) describes the source itself:

```json
{
  "name": "My Team Tools",
  "categories": [
    { "id": "ae",  "name": "After Effects", "icon": "🎬", "color": "#9b59b6" },
    { "id": "c4d", "name": "Cinema 4D",     "icon": "🎲", "color": "#3498db" }
  ]
}
```

### GitHub Releases source (`type: "github"`)

Reads tool manifests from a public (or token-authenticated) GitHub repository
and downloads release assets on demand.

The repository must contain either:
- A `catalog.json` at the repo root with a `tools` array of manifests, **or**
- Individual `tool.manifest.json` files discovered via the GitHub tree API.

Release assets are cached in `userData/cache/` and refreshed when a new
version is found.

**Optional GitHub token:** stored in `userData/settings.json` under
`githubToken`. Needed for private repos or to avoid rate-limiting.

---

## Trust levels

Every source has a trust level, toggled by the shield icon in Settings:

| Level | Icon | Behaviour |
|---|---|---|
| `trusted` | 🟢 shield | Tools install without extra prompts. |
| `untrusted` | 🟡 shield | Tools that run installer scripts (`os_tool`, `bundle`) show a confirmation dialog before running. |

**Default trust:**
- Sources you add manually via **Add Folder** → `trusted`
- Sources you add via **Add GitHub Repo** → `untrusted`

Flip the trust level on any source at any time. Changes take effect on the
next scan.

---

## Team sharing

To share a source with a team:

1. Create a folder on a shared drive (Google Drive, Dropbox, etc.) with the
   layout shown above, including a `hub.json`.
2. Each team member adds the folder as a source in their hub.
3. As you add or update tools in the folder, team members get update badges
   automatically on their next scan.

Or use a GitHub repository:

1. Publish `tool.manifest.json` files in a GitHub repo (public or private).
2. Attach release assets matching the `downloadUrl` or `localSourcePath`
   fields.
3. Team members add the repo as a `github` source.

---

## Adding a custom source type

Implement `ToolSourceService` from `src/main/sources/types.ts`:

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

Register it in `src/main/sources/source-registry.ts` (`buildSource` function).

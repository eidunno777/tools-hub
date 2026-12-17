# Release history: design note

Status: proposal. Nothing here is built. Build only after the artist handoff test passes.

## Goal

After a bad publish, a second machine can get the previous release back without the author's workspace.

## Layout

```
<shared folder>/
  <Tool>/                        live copy, unchanged (existing clients keep working)
  _releases/<id>/<version>/      immutable copy of that release
  _releases/<id>/<version>.json  sidecar (see below)
```

- `_releases` starts with `_`, so every scanner skips it (`catalog-scanner.ts:156`). Old clients ignore it.
- The sidecar holds what the manifest cannot (the schema rejects unknown fields):

```json
{
  "id": "my-tool",
  "version": "1.2.3",
  "publishedAt": "2026-12-09T17:00:00Z",
  "publishedBy": "Eddie",
  "restoredFrom": "1.2.1",
  "files": { "my-tool.jsx": "<sha256>", "lib/a.js": "<sha256>" }
}
```

- Publish writes the release folder and sidecar first, then updates the live copy. A crash leaves an extra release, never a half-updated live copy.

## Versions are immutable

"Keep" today republishes the same version with new content. Decision: when the content hash differs from `_releases/<id>/<version>`, Publish must bump (Keep is disabled and says why). Same content, same version is a no-op.

## Restore rolls forward

Restoring old content into the shared folder would leave the author's workspace ahead, and one Publish would reinstate the bad version. So:

1. Copy `_releases/<id>/<old>` into the author's workspace.
2. Bump the patch version (`1.2.3` bad, restore `1.2.1` becomes `1.2.4`).
3. Publish normally. The sidecar records `restoredFrom: "1.2.1"`.

Everyone's update check then sees a newer version. Nobody downgrades silently.

## Who can restore

Same gate as removing a shared copy (`shared-author.ts`): the publisher, or the configured author name matching. Other users can install an older release into their own host (exact-release install, needed by phase 9) but cannot change the shared folder.

## Retention

Keep the last 10 releases per tool. Prune oldest on publish. Never prune the release the live copy matches or any release named by a kit pin.

## Integrity

- Clients hash installed files against the sidecar before reporting "verified".
- A release whose files do not all match the sidecar (cloud sync half-finished) is refused with "Still syncing, try again", and installs nothing.
- Tools with no sidecar (published before this) install as today and are never labelled verified.

## Open questions

- Sidecar location for GitHub sources: GitHub releases already carry `sha256`; reuse it, do not add `_releases`.
- Whether the live copy should become a pointer to the newest release (removes duplication, breaks old clients). Not for v1.

## Done when

- A preset added inside a C4D plug-in survives update and uninstall (copied and live-linked installs both tested).
- A checksum mismatch installs nothing.
- A second machine recovers the previous release after a bad publish.

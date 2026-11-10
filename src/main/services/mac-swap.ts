import { accessSync, constants } from 'fs'
import { dirname } from 'path'

/**
 * macOS self-update without code signing: the app downloads a zip itself (so it
 * is never quarantined), unpacks it with `ditto`, then a detached shell script
 * waits for this process to exit, swaps the .app bundle and relaunches.
 */

/** `/Applications/Tools Hub.app/Contents/MacOS/Tools Hub` → `/Applications/Tools Hub.app`. */
export function bundlePathFromExec(execPath: string): string | null {
  const idx = execPath.indexOf('.app/Contents/MacOS/')
  return idx === -1 ? null : execPath.slice(0, idx + '.app'.length)
}

/** Can we replace the bundle in place (parent folder writable, e.g. /Applications for admin users)? */
export function canSwapInPlace(bundlePath: string): boolean {
  try {
    accessSync(dirname(bundlePath), constants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Arguments: $1 = pid to wait for, $2 = current .app, $3 = new .app.
 * Keeps the old bundle until the new one is fully copied; restores it on failure.
 */
export function buildSwapScript(): string {
  return `#!/bin/sh
PID="$1"; APP="$2"; NEW="$3"; OLD="$APP.old-update"
n=0
while kill -0 "$PID" 2>/dev/null && [ $n -lt 150 ]; do sleep 0.2; n=$((n+1)); done
rm -rf "$OLD"
if mv "$APP" "$OLD"; then
  if ditto "$NEW" "$APP"; then
    rm -rf "$OLD"
  else
    rm -rf "$APP"
    mv "$OLD" "$APP"
  fi
fi
xattr -dr com.apple.quarantine "$APP" 2>/dev/null
rm -rf "$(dirname "$NEW")"
open "$APP"
`
}

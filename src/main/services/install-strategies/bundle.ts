import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'fs'
import { createHash } from 'crypto'
import { dirname, join } from 'path'
import { execFile, execSync } from 'child_process'
import { BrowserWindow } from 'electron'
import AdmZip from 'adm-zip'
import type {
  InstallProgress,
  ManagedFileManifest,
  PlatformPath,
  ToolManifest,
} from '../../../shared/types'
import { nodeSatisfies as nodeRangeSatisfied } from '../../../shared/node-version'
import { expandPath } from '../path-resolver'
import { getCachedNodeVersion } from '../app-detector'
import { HubConfig } from '../../../shared/hub.config'

/**
 * bundle.ts — install strategy for `toolType: "bundle"`.
 *
 * Handles full-app distributions like Motion Lab. The install root
 * looks like a Git checkout (flat layout) and is tracked via
 * `.install-manifest.json` (sha256 per file) so updates can do a
 * minimal diff instead of nuking the directory.
 *
 * Both fresh installs and updates funnel through `runBundleInstall`.
 * Update vs fresh is decided by the presence of a local
 * `.install-manifest.json`.
 *
 * The bundle's own `scripts/install.command` (or `.cmd` on win) runs
 * last as `postInstall` — that script owns npm install + LaunchAgent
 * registration + native shim quarantine-strip, so VR-Art-Tools doesn't
 * have to know anything Motion-Lab-specific.
 */

interface InstallContext {
  /** Source directory: the staged dist-install/ on the Drive mirror. */
  source: string
  /** Resolved install root for this platform. */
  installRoot: string
  /** Tool manifest as declared in catalog.json. */
  tool: ToolManifest
  window: BrowserWindow
}

function sendProgress(window: BrowserWindow, progress: InstallProgress): void {
  window.webContents.send('install-progress', progress)
}

function sha256(absPath: string): string {
  return createHash('sha256').update(readFileSync(absPath)).digest('hex')
}

function readManifest(path: string): ManagedFileManifest | null {
  try {
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf8')) as ManagedFileManifest
  } catch {
    return null
  }
}

function resolvePlatformPath(p: PlatformPath | undefined): string | null {
  if (!p) return null
  const raw = process.platform === 'win32' ? p.windows : p.mac
  if (!raw) return null
  return expandPath(raw)
}

/**
 * Derive the per-arch target id used by the Motion Lab Phase-2 bundle
 * pipeline. Kept in sync intentionally with
 * `HzOS-Motion-System/scripts/build-install-bundle.mjs` which emits
 * `dist-install-<target>/` directories named by this same convention.
 */
function resolveTarget(): string {
  if (process.platform === 'darwin') {
    return process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64'
  }
  if (process.platform === 'win32') return 'win-x64'
  throw new Error(
    `Motion Lab does not support host platform ${process.platform}/${process.arch}. ` +
      `Run on macOS (arm64 or x64) or Windows (x64).`
  )
}

/**
 * Resolve where the bundle source lives on the Drive mirror.
 *
 * Three accepted layouts, checked in order:
 *
 *   1. The provided path already ends in a `dist-install*` segment
 *      (e.g. `Foo/dist-install-mac-arm64`). Treated as fully
 *      qualified and used as-is.
 *
 *   2. Flat layout — `<resolvedLocalPath>/.install-manifest.json`
 *      sits at the root and there's no `dist-install-<target>/`
 *      subdir. Returned as-is so the bundle is consumed from the
 *      root. This is the layout produced when the post-commit Drive
 *      sync mirrors the repo root directly (no per-arch staging).
 *
 *   3. Per-arch layout (Motion Lab Phase 2 convention): the producer
 *      emits `dist-install-<target>/` per arch (e.g.
 *      `dist-install-mac-arm64/`). `catalog.json` declares
 *      `localSourcePath` as the parent prefix; we append the right
 *      `dist-install-<target>` subdir based on the current machine.
 */
function resolveBundleSource(
  resolvedLocalPath: string,
  target: string
): string {
  const last = resolvedLocalPath.split(/[\\/]/).pop() || ''
  if (/^dist-install-/.test(last) || last === 'dist-install') {
    return resolvedLocalPath
  }
  const archDir = join(resolvedLocalPath, `dist-install-${target}`)
  if (existsSync(archDir)) return archDir
  if (existsSync(join(resolvedLocalPath, '.install-manifest.json'))) {
    return resolvedLocalPath
  }
  return archDir
}

/**
 * Compare the user's SYSTEM Node version against `requires.node`
 * ('>=20.0.0' style). This intentionally uses the version detected
 * by detectNodeVersionAsync() — which runs the real `node` binary —
 * not process.versions.node, which is Electron's built-in Node and
 * may differ from the user's system installation.
 */
function nodeSatisfies(range: string): boolean {
  const systemNode = getCachedNodeVersion()
  if (!systemNode) {
    // Detection hasn't finished yet (or Node isn't installed).
    // Fail open so the install proceeds; the post-install script will
    // surface the error if Node truly isn't available.
    return true
  }
  return nodeRangeSatisfied(systemNode.version, range)
}

/**
 * Recursively walk a directory, returning relative POSIX paths.
 */
function walk(root: string, rel = ''): string[] {
  const out: string[] = []
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...walk(root, childRel))
    else if (entry.isFile()) out.push(childRel)
  }
  return out
}

function isPreserved(relPath: string, preserve: string[]): boolean {
  for (const p of preserve) {
    if (relPath === p.replace(/\/$/, '')) return true
    if (relPath.startsWith(p)) return true
  }
  return false
}

/**
 * Zip the current install (minus volatile dirs) into
 * `<installRoot>/.backups/v<version>-<date>.zip`. Prune to last 3.
 *
 * Uses `adm-zip` (already a dep — see tool-installer.ts:4).
 */
function backupExisting(installRoot: string, oldVersion: string): string | null {
  const backupsDir = join(installRoot, '.backups')
  mkdirSync(backupsDir, { recursive: true })

  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace(/T/, '_')
    .slice(0, 19)
  const backupPath = join(backupsDir, `v${oldVersion || 'unknown'}-${stamp}.zip`)

  const zip = new AdmZip()
  const skip = new Set(['node_modules', '.backups', '.git', 'projects'])
  function addRecursive(absDir: string, rel = ''): void {
    let entries: import('fs').Dirent[]
    try {
      entries = readdirSync(absDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (skip.has(e.name) && !rel) continue
      const childAbs = join(absDir, e.name)
      const childRel = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        addRecursive(childAbs, childRel)
      } else if (e.isFile()) {
        try {
          zip.addLocalFile(childAbs, dirname(childRel) === '.' ? '' : dirname(childRel))
        } catch {
          // best-effort — skip unreadable
        }
      }
    }
  }
  addRecursive(installRoot)

  try {
    zip.writeZip(backupPath)
  } catch {
    return null
  }

  // Prune to last 3 by mtime.
  try {
    const all = readdirSync(backupsDir)
      .filter((n) => n.endsWith('.zip'))
      .map((n) => ({ name: n, mtime: statSync(join(backupsDir, n)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
    for (const { name } of all.slice(3)) {
      try {
        rmSync(join(backupsDir, name), { force: true })
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }

  return backupPath
}

/**
 * Apply manifest-based file swap. See HzOS-Motion-System/scripts/
 * apply-manifest-diff.mjs for the standalone equivalent — this
 * mirrors that logic in-process for the manager channel.
 */
function applyManifestDiff(
  installRoot: string,
  source: string,
  oldManifest: ManagedFileManifest | null,
  newManifest: ManagedFileManifest
): { copied: number; deleted: number; userModifiedSkipped: number } {
  const preserve = newManifest.preserveOnUpdate || []
  const newSet = new Set(newManifest.files.map((f) => f.path))

  let deleted = 0
  let userModifiedSkipped = 0
  for (const f of oldManifest?.files || []) {
    if (newSet.has(f.path)) continue
    if (isPreserved(f.path, preserve)) continue
    const abs = join(installRoot, f.path)
    if (!existsSync(abs)) continue
    if (sha256(abs) !== f.sha256) {
      userModifiedSkipped++
      continue
    }
    try {
      rmSync(abs, { force: true })
      deleted++
    } catch {
      /* skip */
    }
  }

  let copied = 0
  for (const f of newManifest.files) {
    if (isPreserved(f.path, preserve)) continue
    const src = join(source, f.path)
    const dest = join(installRoot, f.path)
    if (!existsSync(src)) continue
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(src, dest)
    copied++
  }

  // Write the new manifest LAST so a partial failure leaves the user
  // retry-able (old manifest still describes what's actually on disk).
  writeFileSync(
    join(installRoot, '.install-manifest.json'),
    JSON.stringify(newManifest, null, 2) + '\n'
  )

  return { copied, deleted, userModifiedSkipped }
}

function writeChannelFile(installRoot: string, tool: ToolManifest): void {
  const channelFile = join(installRoot, '.install-channel.json')
  // Always ewl-tools channel here — that's the strategy's whole identity.
  // updateUrl=null because the manager polls catalog.json instead of having
  // the install poll Drive itself; this stops in-app UpdateBanner from also
  // popping when EWL Tools Manager's tool card would already show "Update".
  const payload = {
    channel: HubConfig.installChannelName,
    installedAt: new Date().toISOString(),
    toolId: tool.id,
    toolVersion: tool.version,
    updateUrl: null,
    bundleUrl: null,
  }
  writeFileSync(channelFile, JSON.stringify(payload, null, 2) + '\n')
}

function runPostScript(
  installRoot: string,
  scriptRel: string,
  window: BrowserWindow,
  toolId: string
): void {
  const abs = join(installRoot, scriptRel)
  if (!existsSync(abs)) {
    sendProgress(window, {
      toolId,
      progress: -1,
      stage: 'installing',
      message: `post-script missing: ${scriptRel}`,
    })
    return
  }

  // Stream lines back as install-progress messages so the renderer
  // can show npm install / launchagent / plugin-build progress.
  // We use execSync so we block until done; the renderer already
  // shows a spinner while the IPC is mid-flight.
  try {
    if (process.platform === 'win32') {
      execSync(`"${abs}"`, {
        cwd: installRoot,
        env: { ...process.env, [`${HubConfig.installerEnvVarPrefix}_QUIET`]: '1' },
        stdio: ['ignore', 'inherit', 'inherit'],
      })
    } else {
      execSync(`bash "${abs}"`, {
        cwd: installRoot,
        env: { ...process.env, [`${HubConfig.installerEnvVarPrefix}_QUIET`]: '1' },
        stdio: ['ignore', 'inherit', 'inherit'],
      })
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    sendProgress(window, {
      toolId,
      progress: -1,
      stage: 'error',
      message: `post-script failed: ${msg.slice(0, 200)}`,
    })
    throw err
  }
}

// ─────────────────────────────────────────────────────────────────────
// Public entry point
// ─────────────────────────────────────────────────────────────────────

export async function installBundle(ctx: InstallContext): Promise<void> {
  const { source: incomingSource, installRoot, tool, window } = ctx

  // 1. Resolve install root + sanity-check the source.
  //
  //    For Motion Lab (Phase 2): catalog.json's `localSourcePath`
  //    points at the parent dir (e.g. `HzOS-Motion-System/`), and we
  //    derive the per-arch `dist-install-<target>/` subfolder here.
  //    For any other bundle tool whose `localSourcePath` already ends
  //    in `dist-install*`, the helper is a no-op (returns as-is).
  if (!installRoot) throw new Error('installRoot did not resolve for this platform')
  const target = resolveTarget()
  const source = resolveBundleSource(incomingSource, target)
  if (!existsSync(source)) {
    throw new Error(
      `Bundle source not found at ${source}. ` +
        `If this is a per-arch bundle, the Drive mirror may not have a ` +
        `dist-install-${target}/ folder yet — ask the publisher ` +
        `to build the Tauri shim for ${target} and re-sync.`
    )
  }
  const newManifestPath = join(source, '.install-manifest.json')
  if (!existsSync(newManifestPath)) {
    throw new Error(`Bundle is missing .install-manifest.json — rebuild it`)
  }

  // 2. Node version probe
  if (tool.requires?.node && !nodeSatisfies(tool.requires.node)) {
    throw new Error(
      `Node ${process.versions.node} does not satisfy ${tool.requires.node}. ` +
        `Install Node 20+ from https://nodejs.org and retry.`
    )
  }

  // 3. Read old + new manifests
  const oldManifest = readManifest(join(installRoot, '.install-manifest.json'))
  const newManifest = readManifest(newManifestPath)!
  const isUpdate = !!oldManifest

  // 4. On update: backup the current install (excluding volatile dirs)
  if (isUpdate) {
    sendProgress(window, {
      toolId: tool.id,
      progress: 5,
      stage: 'installing',
      message: 'Backing up current install',
    })
    backupExisting(installRoot, oldManifest!.version || '')
  } else {
    mkdirSync(installRoot, { recursive: true })
  }

  // 5. Manifest diff: copy/delete files
  sendProgress(window, {
    toolId: tool.id,
    progress: 15,
    stage: 'installing',
    message: isUpdate ? 'Applying update' : 'Copying files',
  })
  const stats = applyManifestDiff(installRoot, source, oldManifest, newManifest)
  sendProgress(window, {
    toolId: tool.id,
    progress: 55,
    stage: 'installing',
    message: `Copied ${stats.copied} files; ${stats.deleted} removed`,
  })

  // 6. Write the channel marker
  writeChannelFile(installRoot, tool)

  // 7. Run postInstall / postUpdate.
  //    For Motion Lab Phase 2, this is `scripts/install.command` which
  //    handles npm install, LaunchAgent registration, macOS quarantine
  //    strip on the pre-built `Motion Lab.app`, and shim presence
  //    check. The legacy install-time `buildAppShim()` step was
  //    retired — the native shim now ships inside the bundle.
  const postRel = resolvePlatformPath(isUpdate ? tool.postUpdate ?? tool.postInstall : tool.postInstall)
  if (postRel) {
    sendProgress(window, {
      toolId: tool.id,
      progress: 70,
      stage: 'installing',
      message: 'Running post-install (npm install + service registration)',
    })
    runPostScript(installRoot, relativeFromInstallRoot(installRoot, postRel) || postRel, window, tool.id)
  }
}

/**
 * Resolve a path that may either be an absolute path (returned by
 * expandPath) or a path relative to the install root. If it's
 * absolute and lives inside the install root, return the relative
 * form so the runner can chdir cleanly.
 */
function relativeFromInstallRoot(installRoot: string, p: string): string | null {
  if (!p) return null
  if (p.startsWith(installRoot)) {
    return p.slice(installRoot.length).replace(/^[\\/]+/, '')
  }
  return p
}

/**
 * Resolve a `PlatformPath` against the install root for callers that
 * receive a manifest-relative string (the catalog uses relative
 * paths like `scripts/install.command`).
 */
export function resolvePostScriptPath(
  installRoot: string,
  pp: PlatformPath | undefined
): string | null {
  if (!pp) return null
  const raw = process.platform === 'win32' ? pp.windows : pp.mac
  if (!raw) return null
  // If raw is relative, join under install root; expandPath handles ~ / env vars too.
  const expanded = expandPath(raw) || raw
  if (expanded.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(expanded)) return expanded
  return join(installRoot, expanded)
}

export const __testables__ = {
  applyManifestDiff,
  isPreserved,
  nodeSatisfies,
  resolveBundleSource,
  resolveTarget,
  sha256,
}

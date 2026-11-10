/**
 * install-ledger.ts — persists per-tool install records.
 *
 * When a tool is installed the hub writes a ledger entry recording the
 * installed version.  On subsequent loads, `checkInstallStatus` reads the
 * ledger and compares versions (semver) instead of MD5-hashing source files
 * from the network drive — making cold-start much faster.
 *
 * The ledger is keyed by (toolId, hostId, hostVersion).  Tools that don't
 * target a specific host app (os_tool, bundle, figma_plugin) use
 * hostVersion: ''.
 *
 * Missing entries fall back to the legacy file-exists + MD5 path in
 * install-detector.ts so existing installs (before the ledger was introduced)
 * continue to work.
 */

import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

export interface LedgerEntry {
  toolId: string
  /** Version from the manifest at install time. */
  version: string
  /** Host adapter id, e.g. 'aftereffects', 'houdini', 'os'. */
  hostId: string
  /** Host app version, e.g. '2024', '21.0', or '' for host-agnostic tools. */
  hostVersion: string
  /** Absolute path the tool was installed into (for uninstall). */
  installPath?: string
  /** Ordered list of installed file paths relative to installPath. */
  files?: string[]
  /** Installed as a live link to a workspace tool (dev install), not a copy. */
  linked?: boolean
  installedAt: string
  updatedAt?: string
}

interface Ledger {
  schemaVersion: 1
  entries: LedgerEntry[]
}

// ─── I/O ─────────────────────────────────────────────────────────────────────

function getLedgerPath(): string {
  return join(app.getPath('userData'), 'installs.json')
}

let _cache: Ledger | null = null

function readLedger(): Ledger {
  if (_cache) return _cache
  try {
    const p = getLedgerPath()
    if (!existsSync(p)) {
      _cache = { schemaVersion: 1, entries: [] }
      return _cache
    }
    _cache = JSON.parse(readFileSync(p, 'utf-8')) as Ledger
    return _cache
  } catch {
    _cache = { schemaVersion: 1, entries: [] }
    return _cache
  }
}

function writeLedger(ledger: Ledger): void {
  try {
    writeFileSync(getLedgerPath(), JSON.stringify(ledger, null, 2))
    _cache = ledger
  } catch (err) {
    console.warn('[ledger] Failed to write:', err)
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** Return all ledger entries for a tool id. */
export function getLedgerEntries(toolId: string): LedgerEntry[] {
  return readLedger().entries.filter((e) => e.toolId === toolId)
}

/** Ids of tools currently installed as live links to a workspace source. */
export function getLinkedToolIds(): string[] {
  return [...new Set(readLedger().entries.filter((e) => e.linked).map((e) => e.toolId))]
}

/** Return the ledger entry for a specific (toolId, hostVersion) pair. */
export function getLedgerEntry(
  toolId: string,
  hostVersion: string
): LedgerEntry | undefined {
  return readLedger().entries.find(
    (e) => e.toolId === toolId && e.hostVersion === hostVersion
  )
}

/**
 * Write (or overwrite) a ledger entry.
 * Pass hostVersion: '' for tools that are not app-version-specific.
 */
export function upsertLedgerEntry(entry: Omit<LedgerEntry, 'installedAt' | 'updatedAt'>): void {
  const ledger = readLedger()
  const now = new Date().toISOString()
  const idx = ledger.entries.findIndex(
    (e) => e.toolId === entry.toolId && e.hostVersion === entry.hostVersion
  )
  if (idx >= 0) {
    ledger.entries[idx] = { ...entry, installedAt: ledger.entries[idx].installedAt, updatedAt: now }
  } else {
    ledger.entries.push({ ...entry, installedAt: now })
  }
  writeLedger(ledger)
}

/**
 * Remove all ledger entries for a tool (optionally filtered to one host version).
 */
export function removeLedgerEntry(toolId: string, hostVersion?: string): void {
  const ledger = readLedger()
  ledger.entries = ledger.entries.filter((e) => {
    if (e.toolId !== toolId) return true
    if (hostVersion !== undefined && e.hostVersion !== hostVersion) return true
    return false
  })
  writeLedger(ledger)
}

/** Force a cache refresh (e.g. after an external change). */
export function invalidateLedgerCache(): void {
  _cache = null
}

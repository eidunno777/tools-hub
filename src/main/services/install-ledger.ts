/**
 * install-ledger.ts — persists per-tool install records.
 *
 * Every install writes one entry recording what was put where. Status checks read it
 * (version + content-hash comparison) instead of hashing files on a network drive, and
 * uninstall / update delete exactly the files recorded here.
 *
 * An entry is keyed by (toolId, hostId, installPath): `installPath` is the host folder the
 * tool was installed into (e.g. After Effects' Scripts folder), so one tool installed into two
 * host versions gets two entries, and tools that share a folder across versions (CEP) get one.
 * Tools without a host folder (os_tool) use installPath ''.
 *
 * Record format (schemaVersion 2), `installs.json` in userData:
 *   toolId        manifest id
 *   hostId        host adapter id ('aftereffects', 'blender', 'os', ...)
 *   hostVersion   host version label, informational only (not part of the key)
 *   installPath   host folder written into (absolute)
 *   files         every file written, absolute. Live links record the link itself, not its contents
 *   contentHash   hashToolDir() of the source at install time (copied folder/workspace tools)
 *   version       manifest version at install time
 *   linked        installed as a live link to a workspace tool
 *
 * Files from before schemaVersion 2 are migrated in place on load.
 */

import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { isAbsolute, join, resolve, sep } from 'path'

export interface LedgerEntry {
  toolId: string
  /** Version from the manifest at install time. */
  version: string
  /** Host adapter id, e.g. 'aftereffects', 'houdini', 'os'. */
  hostId: string
  /** Host app version, e.g. '2024', '21.0', or '' for host-agnostic tools. Informational; not part of the key. */
  hostVersion: string
  /** Absolute host folder the tool was installed into. Part of the key. */
  installPath?: string
  /** Absolute paths of every file written (for live links: the link or stub itself). */
  files?: string[]
  /** hashToolDir() of the tool's source folder when it was installed (not recorded for live links). */
  contentHash?: string
  /** Installed as a live link to a workspace tool (dev install), not a copy. */
  linked?: boolean
  /**
   * `files` lists only what the hub itself wrote (what the source ships). Entries without it come from
   * older versions, which also recorded files found on disk, so their list can include the artist's own files.
   */
  exact?: boolean
  installedAt: string
  updatedAt?: string
}

export type LedgerKey = Pick<LedgerEntry, 'toolId' | 'hostId' | 'installPath'>

interface Ledger {
  schemaVersion: 2
  entries: LedgerEntry[]
}

// ─── Keys & migration ────────────────────────────────────────────────────────

/** Comparable form of a path (case-insensitive on Windows, no trailing separator). */
export function normalizeLedgerPath(p: string | undefined): string {
  if (!p) return ''
  let out = resolve(p)
  while (out.length > 1 && out.endsWith(sep)) out = out.slice(0, -1)
  return process.platform === 'win32' ? out.toLowerCase() : out
}

function keyOf(e: LedgerKey): string {
  return `${e.toolId}\0${e.hostId}\0${normalizeLedgerPath(e.installPath)}`
}

function newer(a: LedgerEntry, b: LedgerEntry): LedgerEntry {
  return (b.updatedAt ?? b.installedAt) >= (a.updatedAt ?? a.installedAt) ? b : a
}

/**
 * Bring any older ledger into schemaVersion 2: drop malformed entries, make recorded files
 * absolute, and collapse entries that now share a key (the most recent wins).
 * Pure; exported for tests.
 */
export function migrateLedger(raw: unknown): { ledger: Ledger; changed: boolean } {
  const src = (raw ?? {}) as { schemaVersion?: number; entries?: unknown }
  const list = Array.isArray(src.entries) ? (src.entries as Partial<LedgerEntry>[]) : []
  const byKey = new Map<string, LedgerEntry>()
  let changed = src.schemaVersion !== 2 || !Array.isArray(src.entries)

  for (const e of list) {
    if (!e || typeof e.toolId !== 'string' || typeof e.hostId !== 'string') {
      changed = true
      continue
    }
    const entry: LedgerEntry = {
      ...(e as LedgerEntry),
      version: typeof e.version === 'string' ? e.version : '',
      hostVersion: typeof e.hostVersion === 'string' ? e.hostVersion : '',
      installedAt: e.installedAt ?? new Date(0).toISOString(),
    }
    if (Array.isArray(e.files)) {
      const abs = e.files
        .filter((f): f is string => typeof f === 'string' && f !== '')
        .map((f) => (isAbsolute(f) ? f : e.installPath ? join(e.installPath, f) : ''))
        .filter(Boolean)
      if (abs.length !== e.files.length || abs.some((f, i) => f !== e.files![i])) changed = true
      entry.files = abs
    }
    const k = keyOf(entry)
    const prev = byKey.get(k)
    if (prev) changed = true
    byKey.set(k, prev ? newer(prev, entry) : entry)
  }
  return { ledger: { schemaVersion: 2, entries: [...byKey.values()] }, changed }
}

// ─── I/O ─────────────────────────────────────────────────────────────────────

function getLedgerPath(): string {
  return join(app.getPath('userData'), 'installs.json')
}

let _cache: Ledger | null = null

function readLedger(): Ledger {
  if (_cache) return _cache
  const empty = (): Ledger => ({ schemaVersion: 2, entries: [] })
  try {
    const p = getLedgerPath()
    if (!existsSync(p)) return (_cache = empty())
    const { ledger, changed } = migrateLedger(JSON.parse(readFileSync(p, 'utf-8')))
    _cache = ledger
    if (changed) writeLedger(ledger)
    return _cache
  } catch {
    return (_cache = empty())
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

/** Every recorded install of a tool (one per host folder it was installed into). */
export function getLedgerEntries(toolId: string): LedgerEntry[] {
  return readLedger().entries.filter((e) => e.toolId === toolId)
}

/** Ids of tools currently installed as live links to a workspace source. */
export function getLinkedToolIds(): string[] {
  return [...new Set(readLedger().entries.filter((e) => e.linked).map((e) => e.toolId))]
}

/** The entry for exactly this (toolId, hostId, installPath), if any. */
export function getLedgerEntry(toolId: string, hostId: string, installPath?: string): LedgerEntry | undefined {
  const k = keyOf({ toolId, hostId, installPath })
  return readLedger().entries.find((e) => keyOf(e) === k)
}

/** Absolute paths of everything recorded for a tool (deduplicated). For a "delete tool" feature. */
export function getRecordedFiles(toolId: string): string[] {
  return [...new Set(getLedgerEntries(toolId).flatMap((e) => e.files ?? []))]
}

/**
 * Write (or overwrite) the entry for (toolId, hostId, installPath).
 * Returns the entry it replaced so the caller can delete files the new install no longer has.
 */
export function upsertLedgerEntry(entry: Omit<LedgerEntry, 'installedAt' | 'updatedAt'>): LedgerEntry | undefined {
  const ledger = readLedger()
  const now = new Date().toISOString()
  const k = keyOf(entry)
  const idx = ledger.entries.findIndex((e) => keyOf(e) === k)
  const previous = idx >= 0 ? ledger.entries[idx] : undefined
  if (idx >= 0) {
    ledger.entries[idx] = { ...entry, installedAt: ledger.entries[idx].installedAt, updatedAt: now }
  } else {
    ledger.entries.push({ ...entry, installedAt: now })
  }
  writeLedger(ledger)
  return previous
}

/** Remove a tool's entries, optionally only those for one host and/or one install folder. */
export function removeLedgerEntry(toolId: string, match: { hostId?: string; installPath?: string } = {}): void {
  const ledger = readLedger()
  const path = match.installPath === undefined ? undefined : normalizeLedgerPath(match.installPath)
  ledger.entries = ledger.entries.filter((e) => {
    if (e.toolId !== toolId) return true
    if (match.hostId !== undefined && e.hostId !== match.hostId) return true
    if (path !== undefined && normalizeLedgerPath(e.installPath) !== path) return true
    return false
  })
  writeLedger(ledger)
}

/** Force a cache refresh (e.g. after an external change). */
export function invalidateLedgerCache(): void {
  _cache = null
}

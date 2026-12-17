import { app, safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { HubSettings, ToolSource } from '../../shared/settings-types'
import { HubConfig } from '../../shared/hub.config'

const DEFAULTS: HubSettings = {
  sources: [],
  hostOverrides: {},
  onboardingComplete: false,
}

export const WORKSPACE_SOURCE_ID = 'workspace'

// ─── Secret storage (injectable for tests) ───────────────────────────────────

export interface SecretStore {
  isAvailable(): boolean
  /** Returns a base64 string. */
  encrypt(plain: string): string
  decrypt(encoded: string): string
}

const electronSecretStore: SecretStore = {
  isAvailable: () => {
    try {
      return safeStorage.isEncryptionAvailable()
    } catch {
      return false
    }
  },
  encrypt: (plain) => safeStorage.encryptString(plain).toString('base64'),
  decrypt: (encoded) => safeStorage.decryptString(Buffer.from(encoded, 'base64')),
}

let secretStore: SecretStore = electronSecretStore

/** Override the secret store (tests). Pass null to restore the Electron one. */
export function setSecretStore(store: SecretStore | null): void {
  secretStore = store ?? electronSecretStore
}

/** Disk form of a source: token encrypted when possible, plaintext only (flagged) otherwise. */
function protectSource(src: ToolSource): ToolSource {
  const { githubToken, githubTokenEnc, githubTokenInsecure, hasGithubToken, ...rest } = src
  void githubTokenInsecure
  void hasGithubToken
  if (!githubToken) return githubTokenEnc ? { ...rest, githubTokenEnc } : rest
  if (secretStore.isAvailable()) {
    try {
      return { ...rest, githubTokenEnc: secretStore.encrypt(githubToken) }
    } catch (err) {
      console.warn('[settings] Token encryption failed; storing unencrypted:', err)
    }
  }
  return { ...rest, githubToken, githubTokenInsecure: true }
}

/** In-memory form of a source: decrypted token, no disk-only fields. */
function revealSource(src: ToolSource): ToolSource {
  const { githubTokenEnc, hasGithubToken, ...rest } = src
  void hasGithubToken
  if (!githubTokenEnc) return rest
  try {
    return { ...rest, githubToken: secretStore.decrypt(githubTokenEnc) }
  } catch (err) {
    console.warn(`[settings] Could not decrypt the GitHub token for source "${src.id}"; it must be re-entered:`, err)
    return rest
  }
}

/** Settings safe to hand to the renderer: GitHub tokens are replaced by `hasGithubToken`. */
export function redactSettings(s: HubSettings): HubSettings {
  return {
    ...s,
    sources: s.sources.map((src) => {
      const { githubToken, githubTokenEnc, ...rest } = src
      return githubToken || githubTokenEnc ? { ...rest, hasGithubToken: true } : rest
    }),
  }
}

/**
 * Keep the single workspace source in lockstep with workspacePath:
 * added first (so drafts shadow their published copy) when set, removed when cleared.
 */
export function syncWorkspaceSource(s: HubSettings): HubSettings {
  const others = s.sources.filter((x) => x.type !== 'workspace')
  if (!s.workspacePath) return { ...s, sources: others }
  const existing = s.sources.find((x) => x.type === 'workspace')
  const ws = {
    id: WORKSPACE_SOURCE_ID,
    type: 'workspace' as const,
    path: s.workspacePath,
    label: existing?.label ?? HubConfig.workspaceFolderName,
    enabled: existing?.enabled ?? true,
    trust: 'trusted' as const,
  }
  return { ...s, sources: [ws, ...others] }
}

function getPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

function readRaw(): Partial<HubSettings> | null {
  try {
    const p = getPath()
    if (!existsSync(p)) return null
    return JSON.parse(readFileSync(p, 'utf-8')) as Partial<HubSettings>
  } catch {
    return null
  }
}

function writeSettings(s: HubSettings): void {
  try {
    const synced = syncWorkspaceSource(s)
    writeFileSync(getPath(), JSON.stringify({ ...synced, sources: synced.sources.map(protectSource) }, null, 2))
  } catch (err) {
    console.warn('[settings] Failed to write settings:', err)
  }
}

export function loadSettings(): HubSettings {
  const parsed = readRaw()
  if (!parsed) return { ...DEFAULTS }
  const rawSources = parsed.sources ?? DEFAULTS.sources

  // Migrate: plaintext tokens (or flagged-insecure ones) move to encrypted storage once available.
  const needsMigration = secretStore.isAvailable() && rawSources.some((x) => x.githubToken && !x.githubTokenEnc)

  const settings: HubSettings = {
    sources: rawSources.map(revealSource),
    hostOverrides: parsed.hostOverrides ?? DEFAULTS.hostOverrides,
    onboardingComplete: parsed.onboardingComplete ?? DEFAULTS.onboardingComplete,
    workspacePath: parsed.workspacePath,
    defaultPublishTarget: parsed.defaultPublishTarget,
    authorName: parsed.authorName,
    intent: parsed.intent,
    checklistDismissed: parsed.checklistDismissed,
    importedOnce: parsed.importedOnce,
  }
  if (needsMigration) {
    settings.sources = settings.sources.map((x) => (x.githubTokenInsecure ? { ...x, githubTokenInsecure: undefined } : x))
    writeSettings(settings)
  }
  return settings
}

export function saveSettings(s: HubSettings): void {
  // A source arriving without githubToken (e.g. a redacted renderer round-trip)
  // keeps the stored token; an explicit '' clears it.
  const stored = new Map(loadSettings().sources.map((x) => [x.id, x.githubToken]))
  const merged: HubSettings = {
    ...s,
    sources: s.sources.map((x) =>
      x.type === 'github' && x.githubToken === undefined && stored.get(x.id)
        ? { ...x, githubToken: stored.get(x.id) }
        : x
    ),
  }
  writeSettings(merged)
}

export function patchSettings(patch: Partial<HubSettings>): HubSettings {
  const current = loadSettings()
  const updated: HubSettings = syncWorkspaceSource({ ...current, ...patch })
  saveSettings(updated)
  return updated
}

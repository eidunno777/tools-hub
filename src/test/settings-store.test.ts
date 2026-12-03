import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const state = vi.hoisted(() => ({ userData: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => state.userData },
  safeStorage: {},
}))

import { loadSettings, saveSettings, patchSettings, redactSettings, setSecretStore, type SecretStore } from '../main/services/settings-store'
import type { HubSettings, ToolSource } from '../shared/settings-types'

// Reversible fake: "enc:" + reversed string, base64-wrapped.
const fakeStore = (available = true): SecretStore => ({
  isAvailable: () => available,
  encrypt: (p) => Buffer.from('enc:' + [...p].reverse().join('')).toString('base64'),
  decrypt: (e) => {
    const s = Buffer.from(e, 'base64').toString()
    if (!s.startsWith('enc:')) throw new Error('bad ciphertext')
    return [...s.slice(4)].reverse().join('')
  },
})

const gh = (over: Partial<ToolSource> = {}): ToolSource => ({
  id: 'gh', type: 'github', githubRepo: 'org/repo', enabled: true, trust: 'untrusted', ...over,
})
const settings = (...sources: ToolSource[]): HubSettings => ({ sources, hostOverrides: {}, onboardingComplete: true })
const file = (): string => join(state.userData, 'settings.json')
const disk = (): { sources: ToolSource[] } => JSON.parse(readFileSync(file(), 'utf-8'))

beforeEach(() => {
  state.userData = mkdtempSync(join(tmpdir(), 'settings-store-'))
  setSecretStore(fakeStore())
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  setSecretStore(null)
  vi.restoreAllMocks()
  rmSync(state.userData, { recursive: true, force: true })
})

describe('githubToken storage', () => {
  it('writes the token encrypted and reads it back decrypted', () => {
    saveSettings(settings(gh({ githubToken: 'ghp_secret' })))
    const raw = readFileSync(file(), 'utf-8')
    expect(raw).not.toContain('ghp_secret')
    expect(disk().sources[0].githubToken).toBeUndefined()
    expect(disk().sources[0].githubTokenEnc).toBeTruthy()
    expect(loadSettings().sources[0].githubToken).toBe('ghp_secret')
    expect(loadSettings().sources[0].githubTokenEnc).toBeUndefined()
  })

  it('falls back to flagged plaintext when encryption is unavailable', () => {
    setSecretStore(fakeStore(false))
    saveSettings(settings(gh({ githubToken: 'ghp_plain' })))
    expect(disk().sources[0]).toMatchObject({ githubToken: 'ghp_plain', githubTokenInsecure: true })
    expect(loadSettings().sources[0].githubToken).toBe('ghp_plain')
  })

  it('migrates existing plaintext values on load', () => {
    writeFileSync(file(), JSON.stringify(settings(gh({ githubToken: 'ghp_old' }))))
    expect(loadSettings().sources[0].githubToken).toBe('ghp_old')
    const after = disk().sources[0]
    expect(after.githubToken).toBeUndefined()
    expect(after.githubTokenEnc).toBeTruthy()
    expect(readFileSync(file(), 'utf-8')).not.toContain('ghp_old')
  })

  it('migrates flagged-insecure tokens once encryption becomes available', () => {
    setSecretStore(fakeStore(false))
    saveSettings(settings(gh({ githubToken: 'ghp_later' })))
    setSecretStore(fakeStore(true))
    expect(loadSettings().sources[0].githubToken).toBe('ghp_later')
    expect(disk().sources[0]).toMatchObject({ githubTokenEnc: expect.any(String) })
    expect(disk().sources[0].githubTokenInsecure).toBeUndefined()
    expect(disk().sources[0].githubToken).toBeUndefined()
  })

  it('leaves plaintext in place (still flagged) when encryption stays unavailable', () => {
    setSecretStore(fakeStore(false))
    writeFileSync(file(), JSON.stringify(settings(gh({ githubToken: 'ghp_old' }))))
    expect(loadSettings().sources[0].githubToken).toBe('ghp_old')
    expect(disk().sources[0].githubToken).toBe('ghp_old')
  })

  it('drops an undecryptable token instead of throwing', () => {
    writeFileSync(file(), JSON.stringify(settings(gh({ githubTokenEnc: Buffer.from('garbage').toString('base64') }))))
    const s = loadSettings()
    expect(s.sources[0].githubToken).toBeUndefined()
  })

  it('keeps the stored token when a source is saved without one, and clears it on ""', () => {
    saveSettings(settings(gh({ githubToken: 'ghp_keep' })))
    saveSettings(settings(gh({ label: 'renamed' })))
    expect(loadSettings().sources[0]).toMatchObject({ label: 'renamed', githubToken: 'ghp_keep' })
    saveSettings(settings(gh({ githubToken: '' })))
    expect(loadSettings().sources[0].githubToken).toBeUndefined()
    expect(disk().sources[0].githubTokenEnc).toBeUndefined()
  })

  it('patchSettings preserves the token', () => {
    saveSettings(settings(gh({ githubToken: 'ghp_patch' })))
    patchSettings({ authorName: 'Ed' })
    expect(loadSettings().sources[0].githubToken).toBe('ghp_patch')
  })
})

describe('first-run fields', () => {
  it('defaults to no intent and an undismissed checklist when settings.json does not exist', () => {
    const s = loadSettings()
    expect(s.onboardingComplete).toBe(false)
    expect(s.intent).toBeUndefined()
    expect(s.checklistDismissed).toBeUndefined()
  })

  it('loads an old settings file that lacks the new fields', () => {
    writeFileSync(file(), JSON.stringify({ sources: [], hostOverrides: {}, onboardingComplete: true }))
    const s = loadSettings()
    expect(s.onboardingComplete).toBe(true)
    expect(s.intent).toBeUndefined()
    expect(s.checklistDismissed).toBeUndefined()
  })

  it('round-trips intent and checklistDismissed', () => {
    saveSettings({ ...settings(), intent: 'author', checklistDismissed: true })
    expect(loadSettings()).toMatchObject({ intent: 'author', checklistDismissed: true })
  })
})

describe('redactSettings', () => {
  it('never exposes the raw token or ciphertext', () => {
    saveSettings(settings(gh({ githubToken: 'ghp_secret' }), gh({ id: 'other' })))
    const out = redactSettings(loadSettings())
    expect(JSON.stringify(out)).not.toContain('ghp_secret')
    expect(out.sources[0]).toMatchObject({ id: 'gh', hasGithubToken: true })
    expect(out.sources[0].githubTokenEnc).toBeUndefined()
    expect(out.sources[1].hasGithubToken).toBeUndefined()
  })
})

import { describe, it, expect } from 'vitest'
import { KNOWN_APPS, knownAppDef, matchKnownApp } from '../shared/known-apps'
import { hostDefToKinds, validateHostDef } from '../shared/host-defs'

describe('known apps catalog', () => {
  it.each(KNOWN_APPS.map((a) => [a.id, a] as const))('%s is a valid host with kinds', (_id, app) => {
    const def = knownAppDef(app)
    expect(validateHostDef(def).errors).toEqual([])
    expect(hostDefToKinds(def).length).toBe(Object.keys(app.targets).length)
  })

  it('has unique ids and matches typed names', () => {
    expect(new Set(KNOWN_APPS.map((a) => a.id)).size).toBe(KNOWN_APPS.length)
    expect(matchKnownApp('Ableton Live 12')?.id).toBe('ableton-live')
    expect(matchKnownApp('Claude Code')?.id).toBe('claude-code')
    expect(matchKnownApp('Rive')).toBeUndefined()
  })
})

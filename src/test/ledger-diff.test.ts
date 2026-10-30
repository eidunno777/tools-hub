/**
 * Tests for install ledger semver comparison via the install-detector
 * helper (no Electron dependency — pure logic).
 */

import { describe, it, expect } from 'vitest'

// Inline the semver helpers used by install-detector (no electron import needed)
function parseSemver(v: string): [number, number, number] {
  const m = v.replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return [0, 0, 0]
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)]
}

function semverGt(a: string, b: string): boolean {
  const [aMaj, aMin, aPat] = parseSemver(a)
  const [bMaj, bMin, bPat] = parseSemver(b)
  if (aMaj !== bMaj) return aMaj > bMaj
  if (aMin !== bMin) return aMin > bMin
  return aPat > bPat
}

describe('semver comparison (ledger diff)', () => {
  it('detects newer major', () => {
    expect(semverGt('2.0.0', '1.9.9')).toBe(true)
  })

  it('detects newer minor', () => {
    expect(semverGt('1.2.0', '1.1.9')).toBe(true)
  })

  it('detects newer patch', () => {
    expect(semverGt('1.0.1', '1.0.0')).toBe(true)
  })

  it('returns false for equal versions', () => {
    expect(semverGt('1.0.0', '1.0.0')).toBe(false)
  })

  it('returns false for older version', () => {
    expect(semverGt('1.0.0', '2.0.0')).toBe(false)
  })

  it('handles v-prefix', () => {
    expect(semverGt('v1.1.0', 'v1.0.9')).toBe(true)
  })
})

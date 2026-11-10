import { describe, it, expect } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createHash } from 'crypto'
import { isNewerThan, parseChecksums, pickAsset, sha256OfFile, verifySha256 } from '../main/services/update-utils'
import { buildSwapScript, bundlePathFromExec } from '../main/services/mac-swap'

const assets = [
  'tools-hub-1.2.0-win-x64.exe',
  'tools-hub-1.2.0-mac-arm64.dmg',
  'tools-hub-1.2.0-mac-arm64.zip',
  'tools-hub-1.2.0-mac-x64.dmg',
  'tools-hub-1.2.0-mac-x64.zip',
  'SHA256SUMS.txt',
].map((name) => ({ name, browser_download_url: `https://x/${name}` }))

describe('pickAsset', () => {
  it('picks the exe on Windows', () => {
    expect(pickAsset(assets, 'win32', 'x64')).toMatchObject({ kind: 'exe', asset: { name: 'tools-hub-1.2.0-win-x64.exe' } })
  })

  it('picks the arch-matching zip on macOS', () => {
    expect(pickAsset(assets, 'darwin', 'arm64')?.asset.name).toBe('tools-hub-1.2.0-mac-arm64.zip')
    expect(pickAsset(assets, 'darwin', 'x64')?.asset.name).toBe('tools-hub-1.2.0-mac-x64.zip')
  })

  it('falls back to a dmg for old releases and returns null when nothing fits', () => {
    const old = [{ name: 'Tools Hub-1.0.0.dmg', browser_download_url: 'u' }]
    expect(pickAsset(old, 'darwin', 'arm64')).toMatchObject({ kind: 'dmg' })
    expect(pickAsset(old, 'win32', 'x64')).toBeNull()
    expect(pickAsset(assets, 'linux', 'x64')).toBeNull()
  })
})

describe('isNewerThan', () => {
  it('compares semver numerically', () => {
    expect(isNewerThan('1.10.0', '1.9.9')).toBe(true)
    expect(isNewerThan('v2.0.0', '1.9.9')).toBe(true)
    expect(isNewerThan('1.0.1', '1.0.1')).toBe(false)
    expect(isNewerThan('1.0.0', '1.0.1')).toBe(false)
  })
})

describe('checksums', () => {
  it('parses sha256sum output including binary-mode asterisks and CRLF', () => {
    const a = 'a'.repeat(64)
    const b = 'B'.repeat(64)
    const map = parseChecksums(`${a}  file-one.exe\r\n${b} *file two.zip\nnot a line\n`)
    expect(map.get('file-one.exe')).toBe(a)
    expect(map.get('file two.zip')).toBe('b'.repeat(64))
    expect(map.size).toBe(2)
  })

  it('verifies a file and rejects a mismatch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-sha-'))
    try {
      const p = join(dir, 'f.bin')
      writeFileSync(p, 'hello')
      const good = createHash('sha256').update('hello').digest('hex')
      expect(await sha256OfFile(p)).toBe(good)
      await expect(verifySha256(p, good.toUpperCase())).resolves.toBeUndefined()
      await expect(verifySha256(p, 'f'.repeat(64))).rejects.toThrow('checksum')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('mac swap', () => {
  it('derives the bundle path from the executable', () => {
    expect(bundlePathFromExec('/Applications/Tools Hub.app/Contents/MacOS/Tools Hub')).toBe('/Applications/Tools Hub.app')
    expect(bundlePathFromExec('/usr/local/bin/electron')).toBeNull()
  })

  it('swap script waits for the app, keeps a rollback copy and relaunches', () => {
    const s = buildSwapScript()
    expect(s.startsWith('#!/bin/sh')).toBe(true)
    expect(s).toContain('kill -0 "$PID"')
    expect(s).toMatch(/mv "\$APP" "\$OLD"/)
    expect(s).toMatch(/mv "\$OLD" "\$APP"/) // restore on failure
    expect(s).toContain('ditto "$NEW" "$APP"')
    expect(s).toContain('open "$APP"')
  })
})

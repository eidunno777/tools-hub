import { createHash } from 'crypto'
import { createReadStream } from 'fs'

/** Pure helpers for the self-updater (no electron) so they can be unit tested. */

export const CHECKSUM_ASSET = 'SHA256SUMS.txt'

export interface ReleaseAsset {
  name: string
  browser_download_url: string
}

export type UpdateKind = 'exe' | 'zip' | 'dmg'

export function parseSemver(v: string): [number, number, number] {
  const m = v.replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return [0, 0, 0]
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)]
}

export function isNewerThan(available: string, current: string): boolean {
  const [aMaj, aMin, aPat] = parseSemver(available)
  const [cMaj, cMin, cPat] = parseSemver(current)
  if (aMaj !== cMaj) return aMaj > cMaj
  if (aMin !== cMin) return aMin > cMin
  return aPat > cPat
}

/**
 * Pick the installer for this platform. macOS prefers the arch-matching zip
 * (self-swappable) and falls back to a dmg from older releases.
 */
export function pickAsset(
  assets: ReleaseAsset[],
  platform: NodeJS.Platform,
  arch: string
): { asset: ReleaseAsset; kind: UpdateKind } | null {
  if (platform === 'win32') {
    const asset = assets.find((a) => a.name.endsWith('.exe'))
    return asset ? { asset, kind: 'exe' } : null
  }
  if (platform === 'darwin') {
    const zips = assets.filter((a) => a.name.endsWith('.zip'))
    const zip = zips.find((a) => a.name.includes(`mac-${arch}`)) ?? zips.find((a) => a.name.includes(arch))
    if (zip) return { asset: zip, kind: 'zip' }
    const dmgs = assets.filter((a) => a.name.endsWith('.dmg'))
    const dmg = dmgs.find((a) => a.name.includes(arch)) ?? dmgs[0]
    return dmg ? { asset: dmg, kind: 'dmg' } : null
  }
  return null
}

/** Parse `sha256sum`-style output: "<hex>  <filename>" per line. */
export function parseChecksums(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/)
    if (m) out.set(m[2].trim(), m[1].toLowerCase())
  }
  return out
}

export function sha256OfFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    createReadStream(path)
      .on('data', (c) => hash.update(c))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')))
  })
}

/** A download did not match the checksum its tool declared. Callers must stop, not try another route. */
export class ChecksumMismatchError extends Error {
  constructor(message = 'The downloaded file failed its checksum and was not installed.') {
    super(message)
    this.name = 'ChecksumMismatchError'
  }
}

/** Throws ChecksumMismatchError when the file does not match. A missing expected hash is the caller's decision. */
export async function verifySha256(path: string, expected: string): Promise<void> {
  const actual = await sha256OfFile(path)
  if (actual !== expected.toLowerCase()) throw new ChecksumMismatchError()
}

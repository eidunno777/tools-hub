export type BumpKind = 'none' | 'patch' | 'minor' | 'major'

export function parseSemver(v: string): [number, number, number] {
  const m = String(v ?? '').replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return [0, 0, 0]
  return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)]
}

/** Negative if a < b, 0 if equal, positive if a > b (pre-release tags ignored). */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i]
  }
  return 0
}

export function bumpSemver(v: string, kind: BumpKind): string {
  const [maj, min, pat] = parseSemver(v)
  switch (kind) {
    case 'major':
      return `${maj + 1}.0.0`
    case 'minor':
      return `${maj}.${min + 1}.0`
    case 'patch':
      return `${maj}.${min}.${pat + 1}`
    default:
      return `${maj}.${min}.${pat}`
  }
}

/**
 * Shared Node-version range check. Lives in src/shared/ because it is
 * called from BOTH the main process (bundle install strategy) and the
 * renderer (ToolCard "Install Node 20" CTA gating).
 *
 * Major-version-only semantics, matching the .nvmrc / install.command
 * checks elsewhere in the Motion Lab bundle pipeline.
 *
 *   nodeSatisfies('20.10.0', '>=20.0.0')  // true
 *   nodeSatisfies('18.19.0', '>=20')       // false
 *   nodeSatisfies(null,      '>=20')       // false (no Node detected)
 */
export function nodeSatisfies(
  version: string | null | undefined,
  range: string | null | undefined
): boolean {
  if (!range) return true
  if (!version) return false
  const m = range.match(/(\d+)/)
  if (!m) return true
  const required = parseInt(m[1], 10)
  const cur = parseInt(version.split('.')[0], 10)
  return Number.isFinite(cur) && cur >= required
}

/**
 * host-paths.ts — expand `{var}` path templates used by host definitions
 * (custom `hosts/*.json` and the built-in host defs). Pure Node, no electron.
 */
import { homedir } from 'os'
import { join, normalize } from 'path'
import { appData, isWin, macSupport, programFiles } from './util'

export type Vars = Record<string, string>

export function baseVars(): Vars {
  const home = homedir()
  return {
    home,
    documents: join(home, 'Documents'),
    appData: isWin ? appData() : macSupport(),
    programFiles: isWin ? programFiles()[0] : '/Applications',
  }
}

/** Expand `{var}` and a leading `~`. Returns null if a variable has no value. */
export function expandHostPath(tpl: string, extra: Vars = {}): string | null {
  const vars = { ...baseVars(), ...extra }
  let missing = false
  let out = tpl.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vars[k]
    if (!v) missing = true
    return v ?? ''
  })
  if (missing) return null
  if (out === '~' || out.startsWith('~/') || out.startsWith('~\\')) out = join(vars.home, out.slice(1))
  return normalize(out)
}

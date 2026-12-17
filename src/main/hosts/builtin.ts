/**
 * builtin.ts — build a HostAdapter for a built-in host from a HostDef.
 *
 * Built-in hosts describe their install targets as data, in the same format as
 * custom hosts (`hosts/<id>.json`): path templates per platform. Detection stays
 * in code, and `resolve` handles the few targets a template can't express
 * (the C4D prefs folder, Blender's version folder, ...).
 *
 * Convention: a target named `app-<name>` is the explicit alternative to `<name>`
 * (usually the app's own folder instead of the user's). It is also searched when
 * detecting or uninstalling `<name>`, so installs made there still count.
 */
import { hasOwn } from './util'
import { pathFor, pathUsesInstall, platformKey, type HostDef } from '../../shared/host-defs'
import { expandHostPath } from './host-paths'
import type { HostAdapter, HostInstall } from './types'

export interface BuiltinImpl {
  detect: HostAdapter['detect']
  /** Resolve targets a template can't express. `undefined` falls through to the def's template; `null` means "not resolvable". */
  resolve?(target: string, install: HostInstall): string | null | undefined
  /** Extra folders an earlier install of `target` may live in. */
  legacy?(target: string, install: HostInstall): string[]
  /** Folders the host never loads from that an earlier hub version installed `target` into. */
  stray?(target: string, install: HostInstall): string[]
  postInstall?: HostAdapter['postInstall']
  preUninstall?: HostAdapter['preUninstall']
}

export function resolveFromDef(def: HostDef, target: string, install: HostInstall): string | null {
  if (!hasOwn(def.targets, target)) return null
  const tpl = pathFor(def.targets[target].path, platformKey(process.platform))
  if (!tpl) return null
  if (pathUsesInstall(tpl) && !install.installPath) return null
  return expandHostPath(tpl, { installPath: install.installPath, version: install.version })
}

export function defineBuiltinHost(def: HostDef, impl: BuiltinImpl): HostAdapter {
  const resolveTarget = (target: string, install: HostInstall): string | null => {
    const hooked = impl.resolve?.(target, install)
    if (hooked !== undefined) return hooked
    return resolveFromDef(def, target, install)
  }
  return {
    id: def.id,
    displayName: def.displayName,
    def,
    detect: impl.detect,
    resolveTarget,
    legacyTargetDirs(target, install) {
      const dirs = [...(impl.legacy?.(target, install) ?? [])]
      if (!target.startsWith('app-')) {
        const alt = resolveTarget(`app-${target}`, install)
        if (alt) dirs.push(alt)
      }
      return dirs
    },
    strayTargetDirs: impl.stray,
    postInstall: impl.postInstall,
    preUninstall: impl.preUninstall,
  }
}

/**
 * Host definitions decide where tool files are written, so a definition (often
 * AI-authored or shared) must not be able to aim at places that run code at login
 * or boot, or at system folders. Checked on the path templates, so it holds on
 * both platforms regardless of where the definition was written.
 */
import type { HostDef } from '../../shared/host-defs'

const BLOCKED: Array<{ re: RegExp; why: string }> = [
  { re: /\/start menu\/programs\/startup(\/|$)/, why: 'the Windows Startup folder' },
  { re: /\/programdata\/microsoft\/windows\/start menu/, why: 'the Windows Start Menu' },
  { re: /^[a-z]:\/windows(\/|$)/, why: 'the Windows system folder' },
  { re: /\/windows\/(system32|syswow64|tasks)(\/|$)/, why: 'a Windows system folder' },
  { re: /^%?(systemroot|windir)%?(\/|$)/, why: 'the Windows system folder' },
  { re: /\/library\/(launchagents|launchdaemons|startupitems)(\/|$)/, why: 'a macOS startup folder' },
  { re: /^\/(system|usr|bin|sbin|etc|var|private|boot|dev|proc|sys)(\/|$)/, why: 'a system folder' },
  { re: /\/\.ssh(\/|$)/, why: 'the SSH folder' },
  { re: /\/\.config\/autostart(\/|$)/, why: 'an autostart folder' },
  { re: /\/\.(bashrc|zshrc|zprofile|profile|bash_profile)$/, why: 'a shell startup file' },
]

function normalize(tpl: string): string {
  return tpl.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase()
}

/** Why `tpl` is not an acceptable install target, or null when it is fine. */
export function dangerousPathReason(tpl: string): string | null {
  const n = normalize(tpl)
  if (n.split('/').includes('..')) return 'it contains ".."'
  for (const b of BLOCKED) if (b.re.test(n)) return `it points into ${b.why}`
  return null
}

/** First problem found across every target of a host definition, or null. */
export function dangerousTargetError(def: HostDef): string | null {
  for (const [name, t] of Object.entries(def.targets)) {
    const p = t.path
    const list = typeof p === 'string' ? [p] : [p.windows, p.mac].filter((x): x is string => !!x)
    for (const tpl of list) {
      const why = dangerousPathReason(tpl)
      if (why) return `Target "${name}" (${tpl}) is not allowed: ${why}.`
    }
  }
  return null
}

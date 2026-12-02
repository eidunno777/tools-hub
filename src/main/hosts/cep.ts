/**
 * cep.ts — the one place that makes unsigned CEP panels load.
 *
 * Adobe apps only load unsigned (sideloaded) CEP extensions when
 * PlayerDebugMode=1 is set for the matching CSXS runtime. Both After Effects
 * (`cep_extension`) and Premiere (`premiere-cep`) call this from their host
 * adapter's `postInstall`.
 */
import { execFile } from 'child_process'

/** CSXS runtimes covering Creative Cloud 2019 through current. */
export const CSXS_VERSIONS = ['12', '11', '10', '9']

export interface CepCommand {
  cmd: string
  args: string[]
}

/** The shell commands that enable PlayerDebugMode on `platform` (none elsewhere). */
export function cepDebugCommands(platform: NodeJS.Platform = process.platform): CepCommand[] {
  if (platform === 'win32') {
    return CSXS_VERSIONS.map((v) => ({
      cmd: 'reg',
      args: ['add', `HKCU\\Software\\Adobe\\CSXS.${v}`, '/v', 'PlayerDebugMode', '/t', 'REG_SZ', '/d', '1', '/f'],
    }))
  }
  if (platform === 'darwin') {
    return CSXS_VERSIONS.map((v) => ({ cmd: 'defaults', args: ['write', `com.adobe.CSXS.${v}`, 'PlayerDebugMode', '1'] }))
  }
  return []
}

export type CepRunner = (c: CepCommand) => Promise<void>

const defaultRunner: CepRunner = (c) =>
  new Promise((resolve) => {
    execFile(c.cmd, c.args, { windowsHide: true }, () => resolve())
  })

/** Best-effort: failures never block the install (the panel just won't load until the flag is set). */
export async function enableCepDebugMode(
  run: CepRunner = defaultRunner,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  for (const c of cepDebugCommands(platform)) {
    try {
      await run(c)
    } catch {
      /* non-critical */
    }
  }
}

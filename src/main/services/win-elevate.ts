import { execFile } from 'child_process'

/**
 * Run a PowerShell script elevated (UAC prompt) and wait for it to finish.
 * The app runs as the normal user, so a plain `powershell Copy-Item` into
 * Program Files is denied; this relaunches PowerShell with `-Verb RunAs`.
 * Rejects if the user declines UAC or the script exits non-zero.
 */
export function runElevatedPowerShell(script: string): Promise<void> {
  // The inner script is passed base64-encoded so no quoting survives to bite us.
  const inner = Buffer.from(script, 'utf16le').toString('base64')
  const outer = [
    `$p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden`,
    `-ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','${inner}');`,
    `exit $p.ExitCode`,
  ].join(' ')
  const encodedOuter = Buffer.from(outer, 'utf16le').toString('base64')

  return new Promise((resolve, reject) => {
    execFile(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedOuter],
      { windowsHide: true },
      (error, _stdout, stderr) => {
        if (!error) return resolve()
        const declined = /canceled by the user|operation was canceled/i.test(stderr)
        reject(new Error(declined ? 'Administrator permission was declined.' : (stderr || error.message).trim()))
      }
    )
  })
}

export const psQuote = (s: string): string => `'${s.replace(/'/g, "''")}'`

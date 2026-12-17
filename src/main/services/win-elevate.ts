import { execFile } from 'child_process'
import { readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

/**
 * Run a PowerShell script elevated (UAC prompt) and wait for it to finish.
 * The app runs as the normal user, so a plain `powershell Copy-Item` into
 * Program Files is denied; this relaunches PowerShell with `-Verb RunAs`.
 * Rejects if the user declines UAC or the script exits non-zero.
 *
 * Requests are queued and coalesced: scripts arriving close together (several
 * Install clicks, multi-file tools) share ONE UAC prompt. If the prompt is
 * declined, everything waiting fails at once and new requests fail fast for a
 * short cooldown instead of re-prompting.
 */

interface Job {
  script: string
  resolve: () => void
  reject: (e: Error) => void
}

const COLLECT_MS = 300
const DECLINE_COOLDOWN_MS = 15_000
// Windows caps a command line at ~32k chars; the batch is base64'd twice.
const MAX_BATCH_CHARS = 8_000
const DECLINED_MSG = 'Administrator permission was declined.'

let queue: Job[] = []
let running = false
let timer: NodeJS.Timeout | null = null
let declinedAt = 0

export function runElevatedPowerShell(script: string): Promise<void> {
  if (Date.now() - declinedAt < DECLINE_COOLDOWN_MS) return Promise.reject(new Error(DECLINED_MSG))
  return new Promise((resolve, reject) => {
    queue.push({ script, resolve, reject })
    schedule()
  })
}

function schedule(): void {
  if (running || timer) return
  timer = setTimeout(() => {
    timer = null
    void pump()
  }, COLLECT_MS)
}

async function pump(): Promise<void> {
  if (running || queue.length === 0) return
  running = true
  try {
    const batch: Job[] = []
    let size = 0
    while (queue.length > 0) {
      const next = queue[0]
      if (batch.length > 0 && size + next.script.length > MAX_BATCH_CHARS) break
      size += next.script.length
      batch.push(queue.shift()!)
    }
    await runBatch(batch)
  } finally {
    running = false
    if (queue.length > 0) schedule()
  }
}

function runBatch(batch: Job[]): Promise<void> {
  const resultFile = join(tmpdir(), `ewl-elevate-${process.pid}-${Date.now()}.json`)
  const encoded = batch.map((j) => Buffer.from(j.script, 'utf16le').toString('base64'))

  // Each script runs isolated so one failure doesn't abort the rest; failures
  // are reported by index through a result file (an elevated child's stdout
  // can't be captured).
  const inner = [
    `$r = @{}; $i = 0`,
    `foreach ($b in @(${encoded.map((e) => `'${e}'`).join(',')})) {`,
    `  try { & ([scriptblock]::Create([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($b)))) }`,
    `  catch { $r[('k' + $i)] = $_.Exception.Message }`,
    `  $i++`,
    `}`,
    `$r | ConvertTo-Json -Compress | Set-Content -LiteralPath '${resultFile.replace(/'/g, "''")}' -Encoding UTF8`,
  ].join('\n')
  const innerB64 = Buffer.from(inner, 'utf16le').toString('base64')
  const outer = [
    `$p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden`,
    `-ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','${innerB64}');`,
    `exit $p.ExitCode`,
  ].join(' ')
  const outerB64 = Buffer.from(outer, 'utf16le').toString('base64')

  return new Promise<void>((resolve) => {
    execFile(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', outerB64],
      { windowsHide: true },
      (error, _stdout, stderr) => {
        let failures: Record<string, string> | null = null
        try {
          failures = JSON.parse(readFileSync(resultFile, 'utf8').replace(/^\uFEFF/, '').trim() || '{}')
        } catch {
          /* no result file: elevation never ran, or it crashed */
        }
        rmSync(resultFile, { force: true })

        if (error && !failures) {
          const declined = /canceled by the user|operation was canceled/i.test(stderr)
          if (declined) {
            declinedAt = Date.now()
            const waiting = queue.splice(0)
            for (const j of [...batch, ...waiting]) j.reject(new Error(DECLINED_MSG))
          } else {
            const e = new Error((stderr || error.message).trim())
            for (const j of batch) j.reject(e)
          }
          return resolve()
        }
        batch.forEach((j, i) => {
          const msg = failures?.[`k${i}`]
          if (msg) j.reject(new Error(msg))
          else j.resolve()
        })
        resolve()
      }
    )
  })
}

/** Error for a failed elevated write: says what was not installed and, when UAC was declined, what to do. */
export function elevationError(dest: string, e: Error): Error {
  if (e.message === DECLINED_MSG) {
    return new Error(`Nothing was installed: ${dest} needs administrator permission and the Windows prompt was declined. Install again and approve it.`)
  }
  return new Error(`Could not write to ${dest} as administrator: ${e.message}`)
}

export const psQuote = (s: string): string => `'${s.replace(/'/g, "''")}'`

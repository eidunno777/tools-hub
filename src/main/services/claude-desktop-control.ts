import { execFileSync, spawn } from 'child_process'
import { readdirSync } from 'fs'
import { join } from 'path'

/**
 * Claude Desktop keeps its MCP config in memory and rewrites the file when it saves settings, so an
 * entry written while it is running can be silently dropped. To connect reliably we close Claude,
 * write the config, then reopen it. Windows Store build only; elsewhere callers just show a hint.
 */

const PS_STORE_CLAUDE = `Get-Process Claude -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*WindowsApps*\\Claude_*' }`

function ps(script: string): string {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf-8', windowsHide: true, timeout: 15000 })
}

export function isClaudeDesktopRunning(): boolean {
  if (process.platform !== 'win32') return false
  try {
    return ps(`(${PS_STORE_CLAUDE} | Measure-Object).Count`).trim() !== '0'
  } catch {
    return false
  }
}

export function quitClaudeDesktop(): void {
  try {
    ps(`${PS_STORE_CLAUDE} | Stop-Process -Force`)
  } catch {
    /* already gone */
  }
}

export function launchClaudeDesktop(localAppData: string): boolean {
  try {
    const pkg = readdirSync(join(localAppData, 'Packages')).find((d) => /^Claude_/i.test(d))
    if (!pkg) return false
    spawn('explorer.exe', [`shell:AppsFolder\\${pkg}!Claude`], { detached: true, stdio: 'ignore' }).unref()
    return true
  } catch {
    return false
  }
}

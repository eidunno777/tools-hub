import { existsSync, readdirSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { HubConfig } from '../../shared/hub.config'

export interface CloudRoot {
  /** Provider label, e.g. "Google Drive". */
  provider: string
  /** Absolute path of the provider's sync root. */
  path: string
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** Google Drive "My Drive" roots (drive letter on Windows, CloudStorage on macOS). */
function googleDriveRoots(): string[] {
  const out: string[] = []
  if (process.platform === 'win32') {
    for (let c = 65; c <= 90; c++) {
      const root = `${String.fromCharCode(c)}:\\`
      const mine = join(root, 'My Drive')
      if (existsSync(mine)) out.push(mine)
    }
    const home = join(homedir(), 'My Drive')
    if (existsSync(home)) out.push(home)
  } else {
    const storage = join(homedir(), 'Library', 'CloudStorage')
    for (const name of safeReaddir(storage)) {
      if (!name.startsWith('GoogleDrive')) continue
      const mine = join(storage, name, 'My Drive')
      out.push(existsSync(mine) ? mine : join(storage, name))
    }
    const legacy = join(homedir(), 'Google Drive')
    if (existsSync(legacy)) out.push(legacy)
  }
  return out
}

function prefixedRoots(parent: string, prefix: string): string[] {
  return safeReaddir(parent)
    .filter((n) => n.startsWith(prefix))
    .map((n) => join(parent, n))
}

/** Detect cloud-synced folders on this machine. Only returns paths that exist. */
export function detectCloudRoots(): CloudRoot[] {
  const home = homedir()
  const roots: CloudRoot[] = []
  const add = (provider: string, paths: string[]): void => {
    for (const p of paths) {
      if (existsSync(p) && !roots.some((r) => r.path === p)) roots.push({ provider, path: p })
    }
  }

  add('Google Drive', googleDriveRoots())

  const cloudStorage = join(home, 'Library', 'CloudStorage')
  add('Dropbox', [join(home, 'Dropbox'), ...prefixedRoots(cloudStorage, 'Dropbox')])
  add('OneDrive', [
    ...prefixedRoots(home, 'OneDrive'),
    ...prefixedRoots(cloudStorage, 'OneDrive'),
  ])
  add('iCloud Drive', [
    join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'),
    join(home, 'iCloudDrive'),
  ])
  return roots
}

/** Suggested shared tools folder inside a cloud root. */
export function suggestedSharedFolder(root: CloudRoot): string {
  return join(root.path, HubConfig.sharedFolderName)
}

/** Default location for the user's private workspace. */
export function defaultWorkspacePath(): string {
  return join(homedir(), 'Documents', HubConfig.workspaceFolderName)
}

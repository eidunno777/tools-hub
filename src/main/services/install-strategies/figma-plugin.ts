import { app, clipboard, shell } from 'electron'
import { existsSync, statSync } from 'fs'
import { cp, mkdir, rm } from 'fs/promises'
import { basename, join, resolve, sep } from 'path'
import type { ToolManifest } from '../../../shared/types'

/** Figma can't install plugins from outside the app: users import a local manifest.json themselves. */
export const FIGMA_IMPORT_HINT = 'In Figma: Plugins > Development > Import plugin from manifest…, then paste the copied path.'

export function figmaPluginsRoot(): string {
  return join(app.getPath('documents'), 'Tools Hub Figma Plugins')
}

export function figmaPluginDir(toolId: string): string {
  return join(figmaPluginsRoot(), toolId)
}

/** True if `dir` was created by us (safe to delete), as opposed to a linked workspace folder. */
export function isManagedFigmaDir(dir: string): boolean {
  return resolve(dir).startsWith(resolve(figmaPluginsRoot()) + sep)
}

export interface FigmaInstall {
  dir: string
  manifestPath: string
}

/**
 * Plugin with local files: put them somewhere stable (or use the workspace folder as-is when `live`)
 * so the user can import the manifest into Figma. Otherwise: open the tool's web page.
 */
export async function installFigmaPlugin(
  tool: ToolManifest,
  source: string | null,
  live: boolean
): Promise<FigmaInstall | null> {
  if (source && existsSync(join(source, 'manifest.json')) && statSync(source).isDirectory()) {
    if (live) return { dir: source, manifestPath: join(source, 'manifest.json') }

    const dir = figmaPluginDir(tool.id)
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })
    const skip = new Set(['node_modules', '.git', '.DS_Store'])
    await cp(source, dir, {
      recursive: true,
      filter: (src) => !skip.has(basename(src)) && src !== join(source, 'tool.manifest.json'),
    })
    return { dir, manifestPath: join(dir, 'manifest.json') }
  }

  const url = tool.openUrl || tool.downloadUrl
  if (url) await shell.openExternal(url)
  return null
}

/** Show the manifest in the file manager and copy its path, ready to paste into Figma's import dialog. */
export function revealFigmaManifest(manifestPath: string): void {
  clipboard.writeText(manifestPath)
  shell.showItemInFolder(manifestPath)
}

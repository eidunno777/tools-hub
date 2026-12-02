import { cpSync, existsSync, mkdirSync, statSync } from 'fs'
import { basename, dirname, join } from 'path'
import { runElevatedPowerShell, psQuote } from '../win-elevate'
import type { ToolManifest } from '../../../shared/types'

interface CopyOp {
  src: string
  dest: string
}

const isDenied = (err: unknown): boolean => {
  const code = (err as NodeJS.ErrnoException).code
  return code === 'EACCES' || code === 'EPERM'
}

/** Elevated copy (one UAC prompt, coalesced by runElevatedPowerShell). Directories copy their contents into dest. */
function copyElevated(op: CopyOp): Promise<void> {
  const make = `New-Item -ItemType Directory -Force -Path ${psQuote(statSync(op.src).isDirectory() ? op.dest : dirname(op.dest))} | Out-Null`
  const copy = statSync(op.src).isDirectory()
    ? `Copy-Item -Path (Join-Path ${psQuote(op.src)} '*') -Destination ${psQuote(op.dest)} -Recurse -Force`
    : `Copy-Item -LiteralPath ${psQuote(op.src)} -Destination ${psQuote(op.dest)} -Force`
  return runElevatedPowerShell(`$ErrorActionPreference='Stop'; ${make}; ${copy}`).catch((e: Error) => {
    throw new Error(`Admin copy to ${op.dest} failed: ${e.message}`)
  })
}

async function copyOp(op: CopyOp): Promise<void> {
  try {
    mkdirSync(dirname(op.dest), { recursive: true })
    cpSync(op.src, op.dest, { recursive: true })
  } catch (err) {
    if (!isDenied(err)) throw err
    if (process.platform !== 'win32') {
      throw new Error(`No write permission for ${dirname(op.dest)}. Fix the folder permissions or install manually.`)
    }
    await copyElevated(op)
  }
}

/**
 * Generic copy strategy for `toolType: "host_tool"`.
 *
 *   manifest.files     → copy each { source, destination } into destDir
 *   manifest.fileName  → copy that single file into destDir
 *   otherwise          → copy the whole tool folder to destDir/<folderName || id>
 *
 * `installDetection.relativePath` is relative to destDir, e.g. "Script.jsx"
 * or "MyPlugin/MyPlugin.uplugin".
 *
 * Protected host folders (Program Files) are written through a UAC prompt on Windows.
 */
export async function installHostFiles(tool: ToolManifest, source: string, destDir: string): Promise<void> {
  const sourceIsDir = statSync(source).isDirectory()
  const ops: CopyOp[] = []

  if (tool.files && tool.files.length > 0) {
    for (const f of tool.files) {
      const src = sourceIsDir ? join(source, f.source) : source
      if (!existsSync(src)) throw new Error(`File not found in tool source: ${f.source}`)
      ops.push({ src, dest: join(destDir, f.destination) })
    }
  } else if (tool.fileName) {
    const src = sourceIsDir ? join(source, tool.fileName) : source
    if (!existsSync(src)) throw new Error(`File not found in tool source: ${tool.fileName}`)
    ops.push({ src, dest: join(destDir, basename(tool.fileName)) })
  } else if (sourceIsDir) {
    ops.push({ src: source, dest: join(destDir, tool.folderName || tool.id) })
  } else {
    ops.push({ src: source, dest: join(destDir, basename(source)) })
  }

  // Issued together so denied copies share a single UAC prompt.
  await Promise.all(ops.map(copyOp))
}

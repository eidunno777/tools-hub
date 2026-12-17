import { mkdirSync, cpSync, existsSync, readdirSync } from 'fs'
import { join } from 'path'
import AdmZip from 'adm-zip'
import type { ToolManifest } from '../../../shared/types'

/**
 * A CEP panel only loads if CSXS/manifest.xml sits at the extension root. A packed .zxp is a zip of
 * exactly that, so unpack one found at the root; otherwise refuse instead of installing a dead folder.
 */
function ensureUnpackedCep(dir: string, name: string): void {
  if (existsSync(join(dir, 'CSXS', 'manifest.xml'))) return
  const zxp = readdirSync(dir).find((f) => /\.zxp$/i.test(f))
  if (zxp) {
    new AdmZip(join(dir, zxp)).extractAllTo(dir, true)
    if (existsSync(join(dir, 'CSXS', 'manifest.xml'))) return
  }
  throw new Error(
    `"${name}" is not an unpacked CEP extension: CSXS/manifest.xml is missing${zxp ? ` (even after unpacking ${zxp})` : ''}. Nothing was installed.`
  )
}

export async function installCepExtension(
  tool: ToolManifest,
  downloadedPath: string,
  installDir: string
): Promise<void> {
  ensureUnpackedCep(downloadedPath, tool.name)

  const extensionDir = join(installDir, tool.folderName || tool.id)
  mkdirSync(extensionDir, { recursive: true })

  // Copy extracted folder contents to extension directory
  cpSync(downloadedPath, extensionDir, { recursive: true })

  // PlayerDebugMode (needed for unsigned panels) is enabled by the host adapter's postInstall,
  // which tool-installer runs for every CEP install (see hosts/cep.ts).
}

import { createWriteStream, existsSync, mkdirSync, rmSync } from 'fs'
import { ChecksumMismatchError, verifySha256 } from '../services/update-utils'
import { extractZipSafe, isInsideDir } from '../services/safe-unzip'
import { basename, dirname, join, resolve } from 'path'
import { app } from 'electron'
import https from 'https'
import type { ToolManifest, CategoryInfo } from '../../shared/types'
import type { ToolSourceService } from './types'
import type { ToolSource } from '../../shared/settings-types'
import { HubConfig } from '../../shared/hub.config'

const REQUEST_TIMEOUT_MS = 15_000
const MAX_REDIRECTS = 5
const FOLDER_FETCH_CONCURRENCY = 6

function isRedirect(code?: number): boolean {
  return code === 301 || code === 302 || code === 303 || code === 307 || code === 308
}

/** The file name a download should be saved under: manifest fileName, else the URL's own name. */
export function downloadFileName(tool: Pick<ToolManifest, 'id' | 'fileName' | 'downloadUrl'>): string {
  const clean = (n: string): string => {
    const b = basename(n.replace(/\\/g, '/'))
    return b && b !== '.' && b !== '..' ? b : ''
  }
  if (tool.fileName) {
    const n = clean(tool.fileName)
    if (n) return n
  }
  try {
    const n = clean(decodeURIComponent(new URL(tool.downloadUrl).pathname))
    if (n) return n
  } catch { /* fall through */ }
  return `${tool.id}.zip`
}

/**
 * GitHubReleasesSource — fetches a catalog from a GitHub repository.
 *
 * The repo is expected to have one of:
 *   • A `catalog.json` at the root (same format as the bundled catalog).
 *   • Individual `tool.manifest.json` files discoverable in the repo tree
 *     (e.g. `tools/<name>/tool.manifest.json`).
 *
 * A tool with a `downloadUrl` is downloaded under its real file name (zips are
 * extracted); a tool without one lives as a folder in the repo and is fetched
 * through the git tree API. Results are cached in
 * `userData/source-cache/<sourceId>/` so they survive app restarts.
 *
 * Authentication: pass a GitHub personal access token in `githubToken`
 * to access private repositories.
 */
export class GitHubReleasesSource implements ToolSourceService {
  readonly id: string
  readonly label: string
  readonly trust: 'trusted' | 'untrusted'

  private readonly owner: string
  private readonly repo: string
  private readonly branch: string
  private readonly token?: string
  private readonly cacheDir: string

  constructor(config: ToolSource & { type: 'github' }) {
    this.id = config.id
    this.label = config.label ?? config.githubRepo ?? config.id
    this.trust = config.trust
    const [owner, repo] = (config.githubRepo ?? '/').split('/')
    this.owner = owner ?? ''
    this.repo = repo ?? ''
    this.branch = config.githubBranch ?? 'main'
    this.token = config.githubToken
    this.cacheDir = join(app.getPath('userData'), 'source-cache', this.id)
    mkdirSync(this.cacheDir, { recursive: true })
  }

  // ─── HTTP helpers ──────────────────────────────────────────────────────────

  private headers(url?: string): Record<string, string> {
    const h: Record<string, string> = {
      'User-Agent': `${HubConfig.tempFolderName}/${app.getVersion()}`,
      Accept: 'application/vnd.github+json',
    }
    // Never forward the token to a host that isn't GitHub (e.g. a redirect to a CDN).
    if (this.token && (!url || this.isGitHubHost(url))) h['Authorization'] = `Bearer ${this.token}`
    return h
  }

  private isGitHubHost(url: string): boolean {
    try {
      const host = new URL(url).hostname
      return host === 'github.com' || host === 'api.github.com' || host === 'raw.githubusercontent.com'
    } catch {
      return false
    }
  }

  private rawUrl(path: string): string {
    const encoded = path.split('/').map(encodeURIComponent).join('/')
    return `https://raw.githubusercontent.com/${this.owner}/${this.repo}/${this.branch}/${encoded}`
  }

  private apiUrl(path: string): string {
    return `https://api.github.com/repos/${this.owner}/${this.repo}/${path}`
  }

  private fetchText(url: string, depth = 0): Promise<string> {
    return new Promise((resolvePromise, reject) => {
      if (depth > MAX_REDIRECTS) { reject(new Error('Too many redirects')); return }
      const req = https.get(url, { headers: this.headers(url) }, (res) => {
        if (isRedirect(res.statusCode) && res.headers.location) {
          res.resume()
          this.fetchText(new URL(res.headers.location, url).toString(), depth + 1).then(resolvePromise).catch(reject)
          return
        }
        if (res.statusCode && res.statusCode >= 400) {
          res.resume()
          reject(new Error(`HTTP ${res.statusCode} fetching ${url}`))
          return
        }
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)))
        res.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf-8')))
        res.on('error', reject)
      })
      req.on('error', reject)
      req.setTimeout(REQUEST_TIMEOUT_MS, () => {
        req.destroy()
        reject(new Error(`Timeout fetching ${url}`))
      })
    })
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const text = await this.fetchText(url)
    return JSON.parse(text) as T
  }

  private downloadFile(url: string, dest: string): Promise<void> {
    return new Promise((resolvePromise, reject) => {
      const follow = (location: string, depth = 0): void => {
        if (depth > MAX_REDIRECTS) { reject(new Error('Too many redirects')); return }
        const req = https.get(location, { headers: this.headers(location) }, (res) => {
          if (isRedirect(res.statusCode) && res.headers.location) {
            res.resume()
            follow(new URL(res.headers.location, location).toString(), depth + 1)
            return
          }
          if (res.statusCode && res.statusCode >= 400) {
            res.resume()
            reject(new Error(`HTTP ${res.statusCode} downloading ${location}`))
            return
          }
          const file = createWriteStream(dest)
          file.on('finish', () => resolvePromise())
          file.on('error', reject)
          res.on('error', (err) => { file.destroy(); reject(err) })
          res.pipe(file)
        })
        req.on('error', reject)
        req.setTimeout(REQUEST_TIMEOUT_MS, () => {
          req.destroy()
          reject(new Error(`Timeout downloading ${location}`))
        })
      }
      follow(url)
    })
  }

  // ─── Public API ────────────────────────────────────────────────────────────

  async list(): Promise<ToolManifest[]> {
    try {
      // Prefer a catalog.json at the repo root.
      let manifests: ToolManifest[] = []
      try {
        const catalog = await this.fetchJson<{ tools?: ToolManifest[] }>(
          this.rawUrl('catalog.json')
        )
        manifests = catalog.tools ?? []
      } catch {
        // Fall back: look for tool.manifest.json files in the repo tree.
        manifests = await this.listManifestsFromTree()
      }

      return manifests.map((m) => ({ ...m, _sourceId: this.id, _sourceLabel: this.label, _sourceTrust: this.trust, _sourceType: 'github' as const }))
    } catch (err) {
      console.warn(`[github-source:${this.id}] list() failed:`, err)
      return []
    }
  }

  private async fetchTree(): Promise<Array<{ path: string; type: string }>> {
    const tree = await this.fetchJson<{ tree?: Array<{ path: string; type: string }>; truncated?: boolean }>(
      this.apiUrl(`git/trees/${this.branch}?recursive=1`)
    )
    if (tree.truncated) console.warn(`[github-source:${this.id}] git tree truncated; some files may be missing`)
    return tree.tree ?? []
  }

  private async listManifestsFromTree(): Promise<ToolManifest[]> {
    const manifestPaths = (await this.fetchTree())
      .filter((item) => item.type === 'blob' && item.path.endsWith('tool.manifest.json'))
      .map((item) => item.path)

    const manifests: ToolManifest[] = []
    await Promise.allSettled(
      manifestPaths.map(async (path) => {
        try {
          const raw = await this.fetchText(this.rawUrl(path))
          const parsed = JSON.parse(raw) as ToolManifest
          if (!parsed.id || !parsed.name) return
          // Remember where the folder lives so fetch() can pull it later.
          const dir = dirname(path).replace(/\\/g, '/')
          if (!parsed.localSourcePath && dir !== '.') parsed.localSourcePath = dir
          manifests.push(parsed)
        } catch { /* skip */ }
      })
    )
    return manifests
  }

  async fetch(tool: ToolManifest): Promise<string | null> {
    // Use cache: keyed by toolId + version to avoid re-downloading.
    const cacheKey = `${tool.id}-${tool.version ?? 'latest'}`
    const cachedPath = join(this.cacheDir, cacheKey)
    if (existsSync(cachedPath)) return cachedPath

    try {
      mkdirSync(cachedPath, { recursive: true })
      if (tool.downloadUrl) await this.fetchDownload(tool, cachedPath)
      else await this.fetchFolder(tool, cachedPath)
      return cachedPath
    } catch (err) {
      console.warn(`[github-source:${this.id}] fetch(${tool.id}) failed:`, err)
      rmSync(cachedPath, { recursive: true, force: true }) // never cache an unverified or partial download
      // A wrong checksum is an answer, not a miss: trying another source or an unverified download would defeat it.
      if (err instanceof ChecksumMismatchError) throw err
      return null
    }
  }

  private async fetchDownload(tool: ToolManifest, cachedPath: string): Promise<void> {
    const dest = join(cachedPath, downloadFileName(tool))
    await this.downloadFile(tool.downloadUrl, dest)
    if (tool.sha256) await verifySha256(dest, tool.sha256)
    if (/\.zip$/i.test(dest)) {
      extractZipSafe(dest, cachedPath)
      rmSync(dest, { force: true })
    }
  }

  /** Tools without a downloadUrl are stored as a folder in the repo. */
  private async fetchFolder(tool: ToolManifest, cachedPath: string): Promise<void> {
    const blobs = (await this.fetchTree()).filter((i) => i.type === 'blob').map((i) => i.path)

    const hasFiles = (p: string): boolean => blobs.some((b) => b.startsWith(p + '/'))
    const declared = tool.localSourcePath?.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const byManifest = blobs
      .filter((b) => b.endsWith('/tool.manifest.json'))
      .map((b) => dirname(b))
      .find((d) => basename(d) === tool.id)
    const prefix = [declared, byManifest, tool.id].find((p) => p && hasFiles(p))
    if (!prefix) throw new Error(`Folder for "${tool.id}" not found in ${this.owner}/${this.repo}@${this.branch}`)

    const files = blobs.filter((b) => b.startsWith(prefix + '/'))
    const root = resolve(cachedPath)
    const jobs = files.map((path) => {
      const dest = resolve(root, path.slice(prefix.length + 1))
      if (!isInsideDir(root, dest)) throw new Error(`Unsafe path in repository tree: ${path}`)
      return { path, dest }
    })

    for (let i = 0; i < jobs.length; i += FOLDER_FETCH_CONCURRENCY) {
      await Promise.all(
        jobs.slice(i, i + FOLDER_FETCH_CONCURRENCY).map(async ({ path, dest }) => {
          mkdirSync(dirname(dest), { recursive: true })
          await this.downloadFile(this.rawUrl(path), dest)
        })
      )
    }
  }

  async categories(): Promise<CategoryInfo[]> {
    try {
      const raw = await this.fetchJson<{ categories?: CategoryInfo[] } | CategoryInfo[]>(
        this.rawUrl('hub.json')
      )
      if (Array.isArray(raw)) return raw
      return raw.categories ?? []
    } catch {
      return []
    }
  }
}

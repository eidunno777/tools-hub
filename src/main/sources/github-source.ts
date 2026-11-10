import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { verifySha256 } from '../services/update-utils'
import { join } from 'path'
import { app } from 'electron'
import https from 'https'
import type { ToolManifest, CategoryInfo } from '../../shared/types'
import type { ToolSourceService } from './types'
import type { ToolSource } from '../../shared/settings-types'
import { HubConfig } from '../../shared/hub.config'

const REQUEST_TIMEOUT_MS = 15_000

/**
 * GitHubReleasesSource — fetches a catalog from a GitHub repository.
 *
 * The repo is expected to have one of:
 *   • A `catalog.json` at the root (same format as the bundled catalog).
 *   • Individual `tool.manifest.json` files discoverable at depth ≤ 1
 *     (e.g. `tools/<name>/tool.manifest.json`).
 *
 * Release assets are downloaded to `userData/source-cache/<sourceId>/`
 * so they survive app restarts.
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

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      'User-Agent': `${HubConfig.tempFolderName}/${app.getVersion()}`,
      Accept: 'application/vnd.github+json',
    }
    if (this.token) h['Authorization'] = `Bearer ${this.token}`
    return h
  }

  private rawUrl(path: string): string {
    return `https://raw.githubusercontent.com/${this.owner}/${this.repo}/${this.branch}/${path}`
  }

  private apiUrl(path: string): string {
    return `https://api.github.com/repos/${this.owner}/${this.repo}/${path}`
  }

  private fetchText(url: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const req = https.get(url, { headers: this.headers() }, (res) => {
        if (res.statusCode === 301 || res.statusCode === 302) {
          this.fetchText(res.headers.location ?? url).then(resolve).catch(reject)
          return
        }
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`HTTP ${res.statusCode} fetching ${url}`))
          return
        }
        let body = ''
        res.on('data', (chunk: string) => (body += chunk))
        res.on('end', () => resolve(body))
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
    return new Promise((resolve, reject) => {
      const follow = (location: string, depth = 0): void => {
        if (depth > 5) { reject(new Error('Too many redirects')); return }
        const file = require('fs').createWriteStream(dest)
        https.get(location, { headers: this.headers() }, (res) => {
          if ((res.statusCode === 301 || res.statusCode === 302) && res.headers.location) {
            file.close()
            follow(res.headers.location, depth + 1)
            return
          }
          if (res.statusCode && res.statusCode >= 400) {
            file.close()
            reject(new Error(`HTTP ${res.statusCode} downloading ${location}`))
            return
          }
          res.pipe(file)
          file.on('finish', () => file.close(() => resolve()))
          file.on('error', reject)
        }).on('error', (err) => { file.close(); reject(err) })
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
        // Fall back: look for tool.manifest.json files one level deep.
        manifests = await this.listManifestsFromTree()
      }

      return manifests.map((m) => ({ ...m, _sourceId: this.id, _sourceLabel: this.label, _sourceTrust: this.trust, _sourceType: 'github' as const }))
    } catch (err) {
      console.warn(`[github-source:${this.id}] list() failed:`, err)
      return []
    }
  }

  private async listManifestsFromTree(): Promise<ToolManifest[]> {
    type TreeItem = { path: string; type: string; download_url?: string }
    const tree = await this.fetchJson<{ tree: TreeItem[] }>(
      this.apiUrl(`git/trees/${this.branch}?recursive=1`)
    )
    const manifestPaths = (tree.tree ?? [])
      .filter((item) => item.type === 'blob' && item.path.endsWith('tool.manifest.json'))
      .map((item) => item.path)

    const manifests: ToolManifest[] = []
    await Promise.allSettled(
      manifestPaths.map(async (path) => {
        try {
          const raw = await this.fetchText(this.rawUrl(path))
          const parsed = JSON.parse(raw) as ToolManifest
          if (parsed.id && parsed.name) manifests.push(parsed)
        } catch { /* skip */ }
      })
    )
    return manifests
  }

  async fetch(tool: ToolManifest): Promise<string | null> {
    if (!tool.downloadUrl) return null

    // Use cache: keyed by toolId + version to avoid re-downloading.
    const cacheKey = `${tool.id}-${tool.version ?? 'latest'}`
    const cachedPath = join(this.cacheDir, cacheKey)
    if (existsSync(cachedPath)) {
      // Write a minimal metadata file next to the cache so we know what
      // it contains without parsing the full zip.
      return cachedPath
    }

    try {
      mkdirSync(cachedPath, { recursive: true })
      const ext = tool.downloadUrl.match(/\.(\w+)(?:\?|$)/)?.[1] ?? 'zip'
      const dest = join(cachedPath, `${tool.fileName ?? tool.id}.${ext}`)
      await this.downloadFile(tool.downloadUrl, dest)
      if (tool.sha256) await verifySha256(dest, tool.sha256)
      return cachedPath
    } catch (err) {
      console.warn(`[github-source:${this.id}] fetch(${tool.id}) failed:`, err)
      rmSync(cachedPath, { recursive: true, force: true }) // never cache an unverified or partial download
      return null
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

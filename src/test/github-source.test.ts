import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Readable } from 'stream'
import { EventEmitter } from 'events'
import AdmZip from 'adm-zip'

const state = vi.hoisted(() => ({
  userData: '',
  routes: new Map<string, { status?: number; body?: Buffer | string; location?: string }>(),
  requests: [] as Array<{ url: string; headers: Record<string, string> }>,
}))

vi.mock('electron', () => ({
  app: { getPath: () => state.userData, getVersion: () => '1.0.0' },
}))

vi.mock('https', () => {
  const get = (url: string, opts: { headers: Record<string, string> }, cb: (res: Readable) => void): EventEmitter => {
    state.requests.push({ url, headers: opts.headers })
    const req = Object.assign(new EventEmitter(), { setTimeout: () => req, destroy: () => req })
    const route = state.routes.get(url)
    setImmediate(() => {
      if (!route) {
        req.emit('error', new Error(`unrouted ${url}`))
        return
      }
      const res = Readable.from([Buffer.from(route.body ?? '')]) as Readable & {
        statusCode: number
        headers: Record<string, string>
      }
      res.statusCode = route.status ?? 200
      res.headers = route.location ? { location: route.location } : {}
      cb(res)
    })
    return req
  }
  return { default: { get }, get }
})

import { GitHubReleasesSource } from '../main/sources/github-source'
import type { ToolManifest } from '../shared/types'

const RAW = 'https://raw.githubusercontent.com/org/repo/main/'
const TREE = 'https://api.github.com/repos/org/repo/git/trees/main?recursive=1'

function source(token?: string): GitHubReleasesSource {
  return new GitHubReleasesSource({
    id: 'gh',
    type: 'github',
    githubRepo: 'org/repo',
    githubToken: token,
    enabled: true,
    trust: 'untrusted',
  })
}

const tool = (over: Partial<ToolManifest>): ToolManifest => ({ id: 'my-tool', version: '1.0.0', downloadUrl: '', ...over }) as ToolManifest

beforeEach(() => {
  state.userData = mkdtempSync(join(tmpdir(), 'gh-source-'))
  state.routes.clear()
  state.requests.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(state.userData, { recursive: true, force: true })
})

describe('GitHubReleasesSource.fetch — downloads', () => {
  it('saves under the manifest fileName without doubling the extension', async () => {
    state.routes.set('https://example.com/dl/abc123', { body: 'jsx-content' })
    const dir = await source().fetch(tool({ downloadUrl: 'https://example.com/dl/abc123', fileName: 'my-tool.jsx' }))
    expect(dir).not.toBeNull()
    expect(readdirSync(dir!)).toEqual(['my-tool.jsx'])
    expect(readFileSync(join(dir!, 'my-tool.jsx'), 'utf-8')).toBe('jsx-content')
  })

  it('falls back to the real name in the URL', async () => {
    state.routes.set('https://example.com/releases/My%20Script.jsx?x=1', { body: 'x' })
    const dir = await source().fetch(tool({ downloadUrl: 'https://example.com/releases/My%20Script.jsx?x=1' }))
    expect(readdirSync(dir!)).toEqual(['My Script.jsx'])
  })

  it('cannot be steered outside the cache dir by a hostile fileName', async () => {
    state.routes.set('https://example.com/a.bin', { body: 'x' })
    const dir = await source().fetch(tool({ downloadUrl: 'https://example.com/a.bin', fileName: '../../evil.bin' }))
    expect(readdirSync(dir!)).toEqual(['evil.bin'])
  })

  it('extracts zip archives and removes the archive', async () => {
    const zip = new AdmZip()
    zip.addFile('plugin/manifest.json', Buffer.from('{}'))
    zip.addFile('readme.txt', Buffer.from('hi'))
    state.routes.set('https://example.com/tool.zip', { body: zip.toBuffer() })
    const dir = await source().fetch(tool({ downloadUrl: 'https://example.com/tool.zip' }))
    expect(existsSync(join(dir!, 'plugin', 'manifest.json'))).toBe(true)
    expect(readFileSync(join(dir!, 'readme.txt'), 'utf-8')).toBe('hi')
    expect(existsSync(join(dir!, 'tool.zip'))).toBe(false)
  })

  it('rejects a zip with a traversal entry and caches nothing', async () => {
    const zip = new AdmZip()
    zip.addFile('ok.txt', Buffer.from('ok'))
    zip.addFile('xx/escaped.txt', Buffer.from('bad'))
    // adm-zip sanitises names on add, so patch the same-length name in the raw bytes.
    const raw = zip.toBuffer()
    let at = raw.indexOf('xx/escaped.txt')
    while (at !== -1) {
      raw.write('../escaped.txt', at)
      at = raw.indexOf('xx/escaped.txt', at)
    }
    state.routes.set('https://example.com/evil.zip', { body: raw })
    const dir = await source().fetch(tool({ id: 'evil', downloadUrl: 'https://example.com/evil.zip' }))
    expect(dir).toBeNull()
    expect(String(vi.mocked(console.warn).mock.calls[0]?.[1])).toContain('traversal')
    expect(existsSync(join(state.userData, 'source-cache', 'escaped.txt'))).toBe(false)
    expect(existsSync(join(state.userData, 'source-cache', 'gh', 'evil-1.0.0'))).toBe(false)
  })

  it('does not send the token to a non-GitHub redirect target', async () => {
    state.routes.set('https://github.com/org/repo/releases/download/v1/a.jsx', { status: 302, location: 'https://cdn.example.com/a.jsx' })
    state.routes.set('https://cdn.example.com/a.jsx', { body: 'x' })
    await source('tok').fetch(tool({ downloadUrl: 'https://github.com/org/repo/releases/download/v1/a.jsx' }))
    const [first, second] = state.requests
    expect(first.headers.Authorization).toBe('Bearer tok')
    expect(second.headers.Authorization).toBeUndefined()
  })
})

describe('GitHubReleasesSource.fetch — repo folders', () => {
  const tree = {
    tree: [
      { path: 'tools', type: 'tree' },
      { path: 'tools/my-tool/tool.manifest.json', type: 'blob' },
      { path: 'tools/my-tool/my-tool.jsx', type: 'blob' },
      { path: 'tools/my-tool/lib/helper file.jsx', type: 'blob' },
      { path: 'tools/other/tool.manifest.json', type: 'blob' },
    ],
  }

  beforeEach(() => {
    state.routes.set(TREE, { body: JSON.stringify(tree) })
    state.routes.set(`${RAW}tools/my-tool/tool.manifest.json`, { body: '{"id":"my-tool"}' })
    state.routes.set(`${RAW}tools/my-tool/my-tool.jsx`, { body: 'main' })
    state.routes.set(`${RAW}tools/my-tool/lib/helper%20file.jsx`, { body: 'helper' })
  })

  it('fetches a tool with no downloadUrl as a folder via the git tree, with token', async () => {
    const dir = await source('tok').fetch(tool({}))
    expect(readFileSync(join(dir!, 'my-tool.jsx'), 'utf-8')).toBe('main')
    expect(readFileSync(join(dir!, 'lib', 'helper file.jsx'), 'utf-8')).toBe('helper')
    expect(existsSync(join(dir!, 'tool.manifest.json'))).toBe(true)
    expect(existsSync(join(dir!, 'tools'))).toBe(false)
    expect(state.requests.every((r) => r.headers.Authorization === 'Bearer tok')).toBe(true)
  })

  it('honours localSourcePath', async () => {
    const dir = await source().fetch(tool({ id: 'renamed', localSourcePath: 'tools/my-tool' }))
    expect(existsSync(join(dir!, 'my-tool.jsx'))).toBe(true)
  })

  it('returns null and caches nothing when the folder is not in the repo', async () => {
    const dir = await source().fetch(tool({ id: 'missing' }))
    expect(dir).toBeNull()
    expect(existsSync(join(state.userData, 'source-cache', 'gh', 'missing-1.0.0'))).toBe(false)
  })

  it('list() records the repo folder of tree-discovered manifests', async () => {
    state.routes.set(`${RAW}catalog.json`, { status: 404 })
    state.routes.set(`${RAW}tools/other/tool.manifest.json`, { body: '{"id":"other","name":"Other"}' })
    state.routes.set(`${RAW}tools/my-tool/tool.manifest.json`, { body: '{"id":"my-tool","name":"My Tool"}' })
    const tools = await source().list()
    expect(tools.find((t) => t.id === 'other')?.localSourcePath).toBe('tools/other')
  })
})

import { createHash } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from 'fs'
import { extname, isAbsolute, join, relative } from 'path'

/**
 * Files and folders never copied when publishing or hashing a tool. These are
 * the same rules the old git-hook Drive sync used, now built into the hub.
 */
export const DEFAULT_IGNORES: string[] = [
  // VCS + CI
  '.git/',
  '.gitignore',
  '.gitattributes',
  '.github/',
  '.githooks/',
  // Editor / AI tooling
  '.cursor/',
  '.vscode/',
  '.idea/',
  '.llms/',
  '*.swp',
  '*.swo',
  // Build artifacts
  'node_modules/',
  'out/',
  'dist/',
  'build/',
  '.next/',
  '.cache/',
  'coverage/',
  '__pycache__/',
  '*.pyc',
  // OS junk
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  // Logs
  '*.log',
  'npm-debug.log*',
  'yarn-debug.log*',
  'yarn-error.log*',
  // Secrets: never copy into a shared folder
  '.env',
  '.env.*',
  // Hub bookkeeping
  '.hubignore',
  '.publish.lock',
  '.publish-tmp*',
]

interface Rule {
  re: RegExp
  dirOnly: boolean
  anchored: boolean
}

export interface IgnoreMatcher {
  /** `relPath` uses forward slashes and is relative to the tool root. */
  ignores(relPath: string, isDir: boolean): boolean
}

function globToRegex(glob: string): string {
  return glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\u0000/g, '.*')
}

export function parseIgnoreFile(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
}

export function createIgnoreMatcher(patterns: string[]): IgnoreMatcher {
  const rules: Rule[] = patterns.map((raw) => {
    let p = raw.replace(/\\/g, '/')
    const dirOnly = p.endsWith('/')
    if (dirOnly) p = p.slice(0, -1)
    const anchored = p.startsWith('/') || p.includes('/')
    p = p.replace(/^\//, '')
    return { re: new RegExp(`^${globToRegex(p)}$`), dirOnly, anchored }
  })

  return {
    ignores(relPath: string, isDir: boolean): boolean {
      const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
      const segments = norm.split('/')
      // A path is ignored if any ancestor directory (or itself) matches.
      for (let i = 0; i < segments.length; i++) {
        const isLast = i === segments.length - 1
        const partial = segments.slice(0, i + 1).join('/')
        const partialIsDir = !isLast || isDir
        for (const r of rules) {
          if (r.dirOnly && !partialIsDir) continue
          const subject = r.anchored ? partial : segments[i]
          if (r.re.test(subject)) return true
        }
      }
      return false
    },
  }
}

/** Built-in defaults plus a tool-level `.hubignore`, if present. */
export function loadToolIgnore(toolDir: string): IgnoreMatcher {
  const patterns = [...DEFAULT_IGNORES]
  const file = join(toolDir, '.hubignore')
  if (existsSync(file)) {
    try {
      patterns.push(...parseIgnoreFile(readFileSync(file, 'utf-8')))
    } catch {
      /* unreadable ignore file: fall back to defaults */
    }
  }
  return createIgnoreMatcher(patterns)
}

/** All non-ignored files below `dir` as sorted forward-slash relative paths. */
export function listToolFiles(dir: string, matcher: IgnoreMatcher = loadToolIgnore(dir)): string[] {
  const out: string[] = []
  const walk = (abs: string, rel: string): void => {
    let entries
    try {
      entries = readdirSync(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) {
        if (matcher.ignores(childRel, true)) continue
        walk(join(abs, e.name), childRel)
      } else if (e.isFile()) {
        if (matcher.ignores(childRel, false)) continue
        out.push(childRel)
      }
    }
  }
  walk(dir, '')
  return out.sort()
}

/** sha256 over relative paths + file contents. Stable across machines. */
export function hashToolDir(dir: string, matcher: IgnoreMatcher = loadToolIgnore(dir)): string {
  const h = createHash('sha256')
  for (const rel of listToolFiles(dir, matcher)) {
    h.update(rel)
    h.update('\0')
    try {
      h.update(readFileSync(join(dir, rel)))
    } catch {
      /* unreadable file counts as empty */
    }
    h.update('\0')
  }
  return h.digest('hex')
}

/** Copy the non-ignored files of `src` into `dest` (created if missing). */
export function copyToolDir(src: string, dest: string, matcher: IgnoreMatcher = loadToolIgnore(src)): number {
  mkdirSync(dest, { recursive: true })
  let count = 0
  for (const rel of listToolFiles(src, matcher)) {
    const to = join(dest, ...rel.split('/'))
    mkdirSync(join(to, '..'), { recursive: true })
    copyFileSync(join(src, ...rel.split('/')), to)
    count++
  }
  return count
}

/**
 * Absolute path of `rel` inside `toolDir`, or null when it would escape the folder (absolute path,
 * drive letter, `..`, or a symlink/junction pointing outside). Existing targets are checked after
 * resolving links; missing ones are checked lexically.
 */
export function resolveInsideToolDir(toolDir: string, rel: string): string | null {
  const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!norm || /^[a-zA-Z]:/.test(norm) || norm.includes('\0') || norm.split('/').some((s) => s === '..' || s === '')) return null
  const target = join(toolDir, ...norm.split('/'))
  const lexical = relative(toolDir, target)
  if (!lexical || lexical.startsWith('..') || isAbsolute(lexical)) return null
  try {
    const realRel = relative(realpathSync(toolDir), realpathSync(target))
    if (!realRel || realRel.startsWith('..') || isAbsolute(realRel)) return null
  } catch {
    /* target does not exist yet: the lexical check is all there is */
  }
  return target
}

/** cmd.exe misreads labels and GOTO/CALL targets in LF-only batch files. */
const CRLF_EXTENSIONS = new Set(['.bat', '.cmd'])
/** A CR in a shell script breaks the shebang ("bash\r: bad interpreter") and every command. */
const LF_EXTENSIONS = new Set(['.sh', '.command'])

export function lineEndingFor(rel: string): 'crlf' | 'lf' | null {
  const ext = extname(rel).toLowerCase()
  return CRLF_EXTENSIONS.has(ext) ? 'crlf' : LF_EXTENSIONS.has(ext) ? 'lf' : null
}

/** `data` with the line endings its file type needs; the same buffer when nothing changes or it is binary. */
export function normalizeLineEndings(rel: string, data: Buffer): Buffer {
  const want = lineEndingFor(rel)
  if (!want || data.includes(0)) return data
  const text = data.toString('utf-8')
  const fixed = want === 'crlf' ? text.replace(/\r?\n/g, '\r\n') : text.replace(/\r\n/g, '\n')
  return fixed === text ? data : Buffer.from(fixed, 'utf-8')
}

export function isDirectory(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

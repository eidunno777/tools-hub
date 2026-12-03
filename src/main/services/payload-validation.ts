import { spawnSync } from 'child_process'
import { readFileSync, statSync } from 'fs'
import { extname, join, posix } from 'path'
import { C4D_PLUGIN_ID_PLACEHOLDER } from '../../shared/tool-kinds'
import { listToolFiles, resolveInsideToolDir } from './tool-files'

/**
 * Payload checks for validate_tool: what the manifest schema cannot see.
 *  - ES3 lint for ExtendScript (.jsx): syntax the Adobe engine cannot parse, plus ES5+ library calls it lacks.
 *  - Python syntax check through a local interpreter (skipped silently when none is installed).
 *  - The Cinema 4D template plugin id.
 * Pure Node (no electron).
 */

export interface PayloadIssue {
  severity: 'error' | 'warning'
  file: string
  line?: number
  message: string
}

// ─── Tokenizer ───────────────────────────────────────────────────────────────

type TokenType = 'id' | 'punct' | 'string' | 'template' | 'regex' | 'number'

interface Token {
  type: TokenType
  value: string
  line: number
}

const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '>>>', '<<=', '>>=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**',
]

/** After these a "/" starts a regex literal rather than a division. */
const REGEX_AFTER_KEYWORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else'])

const isIdStart = (c: string): boolean => /[A-Za-z_$]/.test(c) || c > '\x7f'
const isIdPart = (c: string): boolean => /[A-Za-z0-9_$]/.test(c) || c > '\x7f'

/** Splits JavaScript source into tokens, skipping comments and keeping strings, templates and regexes opaque. */
export function tokenize(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  let line = 1
  const n = src.length
  const push = (type: TokenType, value: string, at: number): void => {
    out.push({ type, value, line: at })
  }

  while (i < n) {
    const c = src[i]
    if (c === '\n') {
      line++
      i++
      continue
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\ufeff') {
      i++
      continue
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') line++
        i++
      }
      i += 2
      continue
    }
    if (c === '"' || c === "'") {
      const start = line
      let j = i + 1
      while (j < n && src[j] !== c && src[j] !== '\n') {
        if (src[j] === '\\') {
          if (src[j + 1] === '\n') line++
          j++
        }
        j++
      }
      push('string', src.slice(i, j + 1), start)
      i = j + 1
      continue
    }
    if (c === '`') {
      const start = line
      let j = i + 1
      let depth = 0
      while (j < n && !(src[j] === '`' && depth === 0)) {
        if (src[j] === '\n') line++
        if (src[j] === '\\') j++
        else if (src[j] === '$' && src[j + 1] === '{') {
          depth++
          j++
        } else if (src[j] === '}' && depth > 0) depth--
        j++
      }
      push('template', '`', start)
      i = j + 1
      continue
    }
    if (c === '/') {
      const prev = out[out.length - 1]
      const regexAllowed = !prev || (prev.type === 'punct' && ![')', ']', '}'].includes(prev.value)) || (prev.type === 'id' && REGEX_AFTER_KEYWORD.has(prev.value))
      if (regexAllowed) {
        let j = i + 1
        let inClass = false
        while (j < n && src[j] !== '\n') {
          if (src[j] === '\\') j++
          else if (src[j] === '[') inClass = true
          else if (src[j] === ']') inClass = false
          else if (src[j] === '/' && !inClass) break
          j++
        }
        j++
        while (j < n && isIdPart(src[j])) j++
        push('regex', src.slice(i, j), line)
        i = j
        continue
      }
    }
    if (isIdStart(c)) {
      let j = i + 1
      while (j < n && isIdPart(src[j])) j++
      push('id', src.slice(i, j), line)
      i = j
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i + 1
      while (j < n && /[0-9A-Za-z_.]/.test(src[j])) j++
      push('number', src.slice(i, j), line)
      i = j
      continue
    }
    const p = PUNCTUATORS.find((x) => src.startsWith(x, i))
    // "?." before a digit is a conditional (a?.5:1), not optional chaining.
    if (p === '?.' && /[0-9]/.test(src[i + 2] ?? '')) {
      push('punct', '?', line)
      i++
      continue
    }
    push('punct', p ?? c, line)
    i += (p ?? c).length
  }
  return out
}

// ─── ES3 lint ────────────────────────────────────────────────────────────────

/** Array/String/Object/Function members added after ES3 that ExtendScript does not have. */
const ES5_METHODS = new Set([
  'forEach', 'map', 'filter', 'reduce', 'reduceRight', 'every', 'some', 'trim', 'bind', 'includes', 'startsWith', 'endsWith',
  'padStart', 'padEnd', 'repeat', 'find', 'findIndex', 'flat', 'flatMap', 'fill',
])
const ES5_STATICS: Record<string, Set<string>> = {
  Object: new Set(['keys', 'assign', 'entries', 'values', 'create', 'freeze', 'defineProperty', 'getPrototypeOf']),
  Array: new Set(['isArray', 'from', 'of']),
  Date: new Set(['now']),
}
const ES6_GLOBALS = new Set(['Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Symbol'])

interface Finding {
  severity: 'error' | 'warning'
  rule: string
  message: string
  line: number
}

/** Finds syntax and library use that After Effects, Photoshop, Illustrator and Premiere scripts (ExtendScript, ES3) cannot run. */
export function lintExtendScript(source: string): Finding[] {
  const t = tokenize(source)
  const found: Finding[] = []
  const add = (severity: Finding['severity'], rule: string, message: string, line: number): void => {
    found.push({ severity, rule, message, line })
  }
  const at = (i: number): Token | undefined => t[i]

  for (let i = 0; i < t.length; i++) {
    const tok = t[i]
    const next = at(i + 1)
    const prev = at(i - 1)

    if (tok.type === 'template') add('error', 'template', 'Template strings (`...`) are not supported; concatenate with +.', tok.line)

    if (tok.type === 'punct') {
      if (tok.value === '=>') add('error', 'arrow', 'Arrow functions are not supported; use function () {}.', tok.line)
      else if (tok.value === '...') add('error', 'spread', 'Spread/rest (...) is not supported.', tok.line)
      else if (tok.value === '??' || tok.value === '?.') add('error', 'optional', `"${tok.value}" is not supported; write the check out.`, tok.line)
      else if (tok.value === '**' || tok.value === '**=') add('error', 'exponent', 'The ** operator is not supported; use Math.pow().', tok.line)
      else if ((tok.value === ',') && next && (next.value === '}' || next.value === ']') && next.type === 'punct') {
        add('warning', 'trailing-comma', 'Trailing comma: ExtendScript can misread it (it adds an undefined array element or fails in objects).', tok.line)
      }
      continue
    }
    if (tok.type !== 'id') continue
    const isMember = prev?.type === 'punct' && prev.value === '.'

    if (!isMember) {
      if (tok.value === 'let' && next && (next.type === 'id' || next.value === '[' || next.value === '{')) {
        add('error', 'let', '"let" is not supported; declare with var.', tok.line)
      } else if (tok.value === 'const' && next && (next.type === 'id' || next.value === '[' || next.value === '{')) {
        add('warning', 'const', '"const" is not ES3 (ExtendScript treats it as a function-scoped var at best); declare with var.', tok.line)
      } else if (tok.value === 'class' && next?.type === 'id') {
        add('error', 'class', 'Classes are not supported; use constructor functions and prototypes.', tok.line)
      } else if (tok.value === 'import' && next && (next.type === 'string' || next.type === 'id' || next.value === '{' || next.value === '*') && (!prev || prev.value === ';' || prev.value === '}')) {
        add('error', 'module', 'ES modules (import) are not supported; use #include.', tok.line)
      } else if (tok.value === 'export' && next && (next.type === 'id' || next.value === '{' || next.value === '*') && (!prev || prev.value === ';' || prev.value === '}')) {
        add('error', 'module', 'ES modules (export) are not supported.', tok.line)
      } else if (tok.value === 'async' && next?.value === 'function') {
        add('error', 'async', 'async functions are not supported.', tok.line)
      } else if (tok.value === 'yield' && next && (next.type === 'id' || next.type === 'number' || next.type === 'string')) {
        add('error', 'generator', 'Generators are not supported.', tok.line)
      }

      if ((tok.value === 'var' || tok.value === 'let' || tok.value === 'const') && next && (next.value === '{' || next.value === '[')) {
        add('error', 'destructuring', 'Destructuring is not supported; assign each value separately.', tok.line)
      }

      // for (x of list) / for (var x of list)
      if (tok.value === 'for' && next?.value === '(') {
        let depth = 0
        for (let j = i + 1; j < t.length; j++) {
          const u = t[j]
          if (u.type === 'punct' && u.value === '(') depth++
          else if (u.type === 'punct' && u.value === ')' && --depth === 0) break
          else if (depth === 1 && u.type === 'id' && u.value === 'of' && t[j - 1]?.type === 'id') {
            add('error', 'for-of', 'for...of is not supported; use an indexed for loop (or for...in over plain objects).', tok.line)
            break
          }
        }
      }

      if (tok.value === 'JSON' && next?.value === '.') {
        add('warning', 'json', 'JSON is not built in to ExtendScript; include a json2.js polyfill (#include) or avoid it.', tok.line)
      }
      if (ES6_GLOBALS.has(tok.value) && next && (next.value === '.' || prev?.value === 'new')) {
        add('warning', 'es6-global', `${tok.value} is not available in ExtendScript.`, tok.line)
      }
      const statics = ES5_STATICS[tok.value]
      if (statics && next?.value === '.' && at(i + 2)?.type === 'id' && statics.has(at(i + 2)!.value) && at(i + 3)?.value === '(') {
        add('warning', 'es5-builtin', `${tok.value}.${at(i + 2)!.value}() is not available in ExtendScript unless polyfilled.`, tok.line)
      }
    } else if (ES5_METHODS.has(tok.value) && next?.value === '(') {
      add('warning', 'es5-method', `.${tok.value}() is not available on ExtendScript arrays/strings/functions unless polyfilled; use a loop.`, tok.line)
    }
  }
  return found
}

/** Group repeated findings per rule so a long file does not flood the result. */
function summarize(file: string, findings: Finding[]): PayloadIssue[] {
  const byRule = new Map<string, Finding[]>()
  for (const f of findings) byRule.set(f.rule, [...(byRule.get(f.rule) ?? []), f])
  const out: PayloadIssue[] = []
  for (const list of byRule.values()) {
    const first = list[0]
    const more = list.length > 1 ? ` (${list.length} occurrences, lines ${list.slice(0, 5).map((f) => f.line).join(', ')}${list.length > 5 ? ', ...' : ''})` : ''
    out.push({ severity: first.severity, file, line: first.line, message: `${first.message}${more}` })
  }
  return out
}

// ─── Python ──────────────────────────────────────────────────────────────────

interface PythonCommand {
  cmd: string
  args: string[]
}

let pythonCache: PythonCommand | null | undefined

function run(cmd: string, args: string[], timeoutMs = 15_000): { status: number | null; stdout: string; stderr: string } {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf-8', timeout: timeoutMs, windowsHide: true })
    return { status: r.error ? null : r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' }
  } catch {
    return { status: null, stdout: '', stderr: '' }
  }
}

/** A working Python 3 interpreter on this machine (python3, python or the Windows py launcher), or null. Cached. */
export function findPython(): PythonCommand | null {
  if (pythonCache !== undefined) return pythonCache
  const candidates: PythonCommand[] = [
    { cmd: 'python3', args: [] },
    { cmd: 'python', args: [] },
    { cmd: 'py', args: ['-3'] },
  ]
  pythonCache = null
  for (const c of candidates) {
    // The Windows Store "python" stub exits non-zero and prints nothing useful, so require a real version string.
    const r = run(c.cmd, [...c.args, '--version'], 8_000)
    if (r.status === 0 && /^Python 3\./.test((r.stdout + r.stderr).trim())) {
      pythonCache = c
      break
    }
  }
  return pythonCache
}

/** For tests: forget the cached interpreter. */
export function resetPythonCache(): void {
  pythonCache = undefined
}

const PY_CHECK = 'import sys\ncompile(open(sys.argv[1], "rb").read(), sys.argv[1], "exec")'

/**
 * Compile one file with the local Python (no .pyc is written). Returns null when it compiles or when
 * no Python is available. The check uses the local Python version, which can differ from the host's
 * bundled one, so only syntax is judged.
 */
export function checkPythonFile(absPath: string): { line?: number; message: string } | null {
  const py = findPython()
  if (!py) return null
  const r = run(py.cmd, [...py.args, '-c', PY_CHECK, absPath])
  if (r.status === 0 || r.status === null) return null
  const err = r.stderr.trim().split(/\r?\n/)
  const last = err[err.length - 1] || 'Syntax error'
  const lineMatch = r.stderr.match(/line (\d+)/)
  return { line: lineMatch ? Number(lineMatch[1]) : undefined, message: last }
}

// ─── Installer scripts (os_tool) ─────────────────────────────────────────────

const INSTALLER_TYPES: Record<'windows' | 'mac', Record<string, string[]>> = {
  windows: { bat: ['.bat', '.cmd'], ps1: ['.ps1'], exe: ['.exe'] },
  mac: { sh: ['.sh'], command: ['.command'], pkg: ['.pkg'] },
}
const PLATFORM_LABEL = { windows: 'Windows', mac: 'macOS' }

function readText(abs: string): string | null {
  try {
    const data = readFileSync(abs)
    return data.includes(0) ? null : data.toString('utf-8')
  } catch {
    return null
  }
}

/** Paths a script names relative to its own folder: %~dp0x in batch files, "$(dirname "$0")/x" or $SCRIPT_DIR/x in shell scripts. */
export function scriptRelativeRefs(text: string, kind: 'bat' | 'sh'): string[] {
  const re =
    kind === 'bat'
      ? /%~dp0\\?([^"%!\r\n<>|*?]+)/gi
      : /(?:\$\(\s*dirname\s+"?\$(?:0|\{0\}|\{BASH_SOURCE\[0\]\}|BASH_SOURCE)"?\s*\)|\$\{?(?:SCRIPT_DIR|DIR|HERE)\}?)"?\/([^"'\s$`;|&)]+)/g
  const refs = new Set<string>()
  for (const m of text.matchAll(re)) {
    const ref = m[1].trim().replace(/\\/g, '/').replace(/\/+$/, '')
    if (ref && !ref.includes('*')) refs.add(ref)
  }
  return [...refs]
}

/** platformInstaller entries point at real files of the right type, and installer scripts have usable line endings and references. */
function checkInstaller(files: string[], toolDir: string, manifest: Record<string, unknown> | null | undefined): PayloadIssue[] {
  const issues: PayloadIssue[] = []
  const pi = manifest?.platformInstaller as Record<string, { type?: unknown; path?: unknown }> | undefined
  const scripts = new Set(files.filter((f) => /\.(bat|cmd|sh|command)$/i.test(f)))

  if (manifest?.toolType === 'os_tool' && (!pi || typeof pi !== 'object')) {
    issues.push({ severity: 'error', file: 'tool.manifest.json', message: 'os_tool needs "platformInstaller" with a "windows" and/or "mac" entry ({ type, path }).' })
  }
  if (pi && typeof pi === 'object') {
    const platforms = (['windows', 'mac'] as const).filter((p) => pi[p] || (p === 'mac' && pi.macos))
    if (platforms.length === 0) issues.push({ severity: 'error', file: 'tool.manifest.json', message: 'platformInstaller has neither a "windows" nor a "mac" entry.' })
    else if (platforms.length === 1) {
      const other = platforms[0] === 'windows' ? 'mac' : 'windows'
      issues.push({ severity: 'warning', file: 'tool.manifest.json', message: `platformInstaller has no "${other}" entry, so the tool cannot be installed on ${PLATFORM_LABEL[other]}.` })
    }
    for (const p of platforms) {
      const entry = (pi[p] ?? pi.macos) as { type?: unknown; path?: unknown }
      const where = `platformInstaller.${p}`
      const types = INSTALLER_TYPES[p]
      if (typeof entry?.type !== 'string' || !types[entry.type]) {
        issues.push({ severity: 'error', file: 'tool.manifest.json', message: `${where}.type must be one of ${Object.keys(types).join(', ')}.` })
      }
      if (typeof entry?.path !== 'string' || !entry.path.trim()) {
        issues.push({ severity: 'error', file: 'tool.manifest.json', message: `${where}.path is missing.` })
        continue
      }
      if (entry.path.includes('\\')) {
        issues.push({ severity: 'warning', file: 'tool.manifest.json', message: `${where}.path "${entry.path}" uses backslashes; use forward slashes so it works on every platform.` })
      }
      const rel = entry.path.replace(/\\/g, '/').replace(/^\.?\/+/, '')
      if (!resolveInsideToolDir(toolDir, rel)) {
        issues.push({ severity: 'error', file: 'tool.manifest.json', message: `${where}.path "${entry.path}" is outside the tool folder.` })
        continue
      }
      if (!files.includes(rel)) {
        const caseOnly = files.find((f) => f.toLowerCase() === rel.toLowerCase())
        issues.push(
          caseOnly
            ? { severity: 'error', file: 'tool.manifest.json', message: `${where}.path "${rel}" differs in case from "${caseOnly}"; macOS and the shared folder treat them as different files.` }
            : { severity: 'error', file: 'tool.manifest.json', message: `${where}.path "${rel}" is not in the tool folder.` }
        )
        continue
      }
      const exts = typeof entry.type === 'string' ? types[entry.type] : undefined
      if (exts && !exts.includes(extname(rel).toLowerCase())) {
        issues.push({ severity: 'warning', file: 'tool.manifest.json', message: `${where} is type "${String(entry.type)}" but "${rel}" does not end in ${exts.join(' or ')}.` })
      }
      scripts.add(rel)
    }
  }

  for (const rel of scripts) {
    if (!/\.(bat|cmd|sh|command)$/i.test(rel)) continue
    const text = readText(join(toolDir, ...rel.split('/')))
    if (text === null) continue
    const isBat = /\.(bat|cmd)$/i.test(rel)
    if (isBat && /(^|[^\r])\n/.test(text)) {
      issues.push({ severity: 'warning', file: rel, message: 'Has LF line endings; cmd.exe needs CRLF (labels, GOTO and CALL can misfire). validate_tool with fix=true converts it.' })
    }
    if (!isBat && text.includes('\r\n')) {
      issues.push({ severity: 'error', file: rel, message: 'Has CRLF line endings; macOS shells fail on them ("bad interpreter" / "\\r: command not found"). validate_tool with fix=true converts it.' })
    }
    if (!isBat && !text.startsWith('#!')) {
      issues.push({ severity: 'warning', file: rel, message: 'No shebang line; start it with #!/bin/bash (or #!/bin/sh).' })
    }
    const base = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : ''
    const missing = scriptRelativeRefs(text, isBat ? 'bat' : 'sh').filter((ref) => {
      const p = posix.normalize(base + ref)
      return !files.some((f) => f === p || f.startsWith(`${p}/`))
    })
    if (missing.length) {
      issues.push({ severity: 'warning', file: rel, message: `References ${missing.map((m) => `"${m}"`).join(', ')} next to the script, but the tool folder has no such file or folder.` })
    }
  }
  return issues
}

// ─── Entry point ─────────────────────────────────────────────────────────────

const MAX_FILE_BYTES = 512 * 1024
const MAX_FILES = 60
const JSX_EXTENSIONS = new Set(['.jsx', '.jsxinc'])
const PY_EXTENSIONS = new Set(['.py', '.pyp'])

export interface PayloadReport {
  errors: string[]
  warnings: string[]
  /** What ran, so a clean result is not mistaken for "not checked". */
  checks: { extendScript: number; python: number | 'skipped (no python found)'; installer: boolean }
}

const fmt = (i: PayloadIssue): string => `${i.file}${i.line ? `:${i.line}` : ''}: ${i.message}`

/** Lint and syntax-check the payload files of a tool folder. */
export function validatePayload(toolDir: string, manifest?: Record<string, unknown> | null): PayloadReport {
  const issues: PayloadIssue[] = []
  const files = listToolFiles(toolDir)
  let extendScript = 0
  let python = 0
  const hasPython = findPython() !== null

  for (const rel of files) {
    const ext = extname(rel).toLowerCase()
    const isJsx = JSX_EXTENSIONS.has(ext)
    const isPy = PY_EXTENSIONS.has(ext)
    if (!isJsx && !isPy) continue
    const abs = join(toolDir, ...rel.split('/'))
    try {
      if (statSync(abs).size > MAX_FILE_BYTES) continue
    } catch {
      continue
    }

    if (isJsx && extendScript < MAX_FILES) {
      extendScript++
      let text = ''
      try {
        text = readFileSync(abs, 'utf-8')
      } catch {
        continue
      }
      issues.push(...summarize(rel, lintExtendScript(text)))
    }
    if (isPy && hasPython && python < MAX_FILES) {
      python++
      const bad = checkPythonFile(abs)
      if (bad) issues.push({ severity: 'error', file: rel, line: bad.line, message: `Python syntax error: ${bad.message}` })
    }
  }

  if (manifest?.toolType === 'c4d_plugin') {
    for (const rel of files.filter((f) => PY_EXTENSIONS.has(extname(f).toLowerCase()))) {
      let text = ''
      try {
        text = readFileSync(join(toolDir, ...rel.split('/')), 'utf-8')
      } catch {
        continue
      }
      if (new RegExp(`\\b(?:PLUGIN_ID|id)\\s*=\\s*${C4D_PLUGIN_ID_PLACEHOLDER}\\b`).test(text)) {
        issues.push({
          severity: 'warning',
          file: rel,
          message: `Still uses the template plugin id ${C4D_PLUGIN_ID_PLACEHOLDER}, which every unregistered plugin shares. Register a unique id at https://developers.maxon.net/ (Plugin Cafe) and replace it before sharing the plugin.`,
        })
      }
    }
  }

  const installer = manifest?.toolType === 'os_tool' || !!manifest?.platformInstaller || files.some((f) => /\.(bat|cmd|sh|command)$/i.test(f))
  if (installer) issues.push(...checkInstaller(files, toolDir, manifest))

  return {
    errors: issues.filter((i) => i.severity === 'error').map(fmt),
    warnings: issues.filter((i) => i.severity === 'warning').map(fmt),
    checks: { extendScript, python: hasPython ? python : 'skipped (no python found)', installer },
  }
}

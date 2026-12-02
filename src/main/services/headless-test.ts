import { spawn } from 'child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { delimiter, join } from 'path'
import type { AppVersion } from '../../shared/types'
import { toSnake } from '../../shared/tool-kinds'

/**
 * `test_tool`: run a tool in the host app's headless interpreter and report what happened.
 *   Houdini      hython            imports the package's Python modules, calls startup(), installs HDAs
 *   Blender      blender -b -P     imports the add-on and calls register()/unregister()
 *   Cinema 4D    c4dpy             runs the script/plugin file as __main__
 * Other hosts (After Effects, Photoshop, ...) have no headless runner, so the result says so.
 *
 * The tool's own code runs on this machine, exactly as it would once installed.
 * Pure Node (no electron).
 */

export type HeadlessHost = 'houdini' | 'blender' | 'cinema4d'

export interface HeadlessTarget {
  host: HeadlessHost
  /** Binary name used when looking on PATH and next to the app install. */
  binary: string
}

export interface HeadlessTestInput {
  toolId: string
  toolDir: string
  /** Manifest fields: toolType, host, target, fileName. */
  manifest: Record<string, unknown>
  /** Detected installs for the tool's host, newest first. */
  installs: AppVersion[]
  timeoutMs?: number
  /** Override binary lookup (tests). */
  binaryOverride?: string
}

export interface HeadlessTestResult {
  available: boolean
  /** True when the run finished with exit code 0 and no Python traceback. */
  ok?: boolean
  message?: string
  host?: HeadlessHost
  binary?: string
  exitCode?: number | null
  timedOut?: boolean
  stdout?: string
  stderr?: string
  /** Lines that look like errors (Traceback blocks, "Error:" lines). */
  errors?: string[]
}

const OUTPUT_CAP = 20_000
const DEFAULT_TIMEOUT_MS = 60_000
const MAX_TIMEOUT_MS = 300_000

export function headlessTargetFor(manifest: Record<string, unknown>): HeadlessTarget | null {
  const type = manifest.toolType
  if (type === 'houdini_package' || (type === 'host_tool' && manifest.host === 'houdini')) return { host: 'houdini', binary: 'hython' }
  if (type === 'c4d_script' || type === 'c4d_plugin') return { host: 'cinema4d', binary: 'c4dpy' }
  if (type === 'host_tool' && manifest.host === 'blender' && manifest.target === 'addons') return { host: 'blender', binary: 'blender' }
  return null
}

const exe = (name: string): string => (process.platform === 'win32' ? `${name}.exe` : name)

function onPath(binary: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const p = join(dir, exe(binary))
    if (existsSync(p)) return p
  }
  return null
}

/** Candidate binaries inside one detected install (the install path may be the folder or the .app bundle). */
function candidatesIn(install: string, target: HeadlessTarget): string[] {
  const { host } = target
  const list: string[] = []
  if (host === 'houdini') list.push(join(install, 'bin', exe('hython')))
  if (host === 'blender') {
    list.push(join(install, exe('blender')), join(install, 'Contents', 'MacOS', 'Blender'), join(install, 'Blender.app', 'Contents', 'MacOS', 'Blender'))
  }
  if (host === 'cinema4d') {
    list.push(join(install, exe('c4dpy')), join(install, 'c4dpy.app', 'Contents', 'MacOS', 'c4dpy'), join(install, 'Contents', 'MacOS', 'c4dpy'))
  }
  return list
}

/** First existing headless binary for this host: detected installs (newest first), then $HFS, then PATH. */
export function findHeadlessBinary(target: HeadlessTarget, installs: AppVersion[]): string | null {
  for (const i of installs) {
    for (const c of candidatesIn(i.path, target)) if (existsSync(c)) return c
  }
  if (target.host === 'houdini') {
    if (process.env.HFS) {
      const p = join(process.env.HFS, 'bin', exe('hython'))
      if (existsSync(p)) return p
    }
    // Detected Houdini "installs" are user pref folders, so also look in the default program folders.
    const roots =
      process.platform === 'win32'
        ? [join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Side Effects Software')]
        : ['/Applications/Houdini', '/opt']
    for (const root of roots) {
      let names: string[] = []
      try {
        names = readdirSync(root).filter((n) => /^houdini/i.test(n)).sort().reverse()
      } catch {
        continue
      }
      for (const n of names) {
        const bin = process.platform === 'darwin' ? join(root, n, 'Frameworks', 'Houdini.framework', 'Versions', 'Current', 'Resources', 'bin', 'hython') : join(root, n, 'bin', exe('hython'))
        if (existsSync(bin)) return bin
      }
    }
  }
  return onPath(target.binary)
}

// ─── Runner scripts (Python, executed by the host) ───────────────────────────

const HOUDINI_RUNNER = `import importlib, os, sys, traceback
tool = sys.argv[1]
failed = False
py = os.path.join(tool, "scripts", "python")
if os.path.isdir(py):
    sys.path.insert(0, py)
    for name in sorted(os.listdir(py)):
        full = os.path.join(py, name)
        if name.startswith((".", "_")) and name != "__init__.py":
            continue
        mod = name[:-3] if name.endswith(".py") else name
        if not (name.endswith(".py") or os.path.isfile(os.path.join(full, "__init__.py"))):
            continue
        try:
            m = importlib.import_module(mod)
            print("imported", mod)
            if hasattr(m, "startup"):
                m.startup()
                print("startup() ok:", mod)
        except Exception:
            failed = True
            traceback.print_exc()
otls = os.path.join(tool, "otls")
if os.path.isdir(otls):
    import hou
    for f in sorted(os.listdir(otls)):
        if f.lower().endswith((".hda", ".otl", ".hdalc", ".hdanc")):
            try:
                hou.hda.installFile(os.path.join(otls, f))
                print("installed HDA", f)
            except Exception:
                failed = True
                traceback.print_exc()
print("TOOLS_HUB_TEST", "FAILED" if failed else "OK")
sys.exit(1 if failed else 0)
`

const BLENDER_RUNNER = `import importlib.util, sys, traceback
path = sys.argv[sys.argv.index("--") + 1]
try:
    spec = importlib.util.spec_from_file_location("tools_hub_addon_under_test", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    print("loaded", path)
    mod.register()
    print("register() ok")
    mod.unregister()
    print("unregister() ok")
    print("TOOLS_HUB_TEST OK")
except Exception:
    traceback.print_exc()
    print("TOOLS_HUB_TEST FAILED")
    sys.exit(1)
`

const C4D_RUNNER = `import runpy, sys, traceback
path = sys.argv[1]
try:
    runpy.run_path(path, run_name="__main__")
    print("TOOLS_HUB_TEST OK")
except Exception:
    traceback.print_exc()
    print("TOOLS_HUB_TEST FAILED")
    sys.exit(1)
`

function cap(s: string): string {
  return s.length > OUTPUT_CAP ? `${s.slice(0, OUTPUT_CAP)}\n... (truncated)` : s
}

/** Tracebacks and error lines, so the caller does not have to scan the full output. */
export function extractErrors(text: string): string[] {
  const lines = text.split(/\r?\n/)
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (/^Traceback \(most recent call last\)/.test(lines[i])) {
      let j = i + 1
      while (j < lines.length && (/^\s/.test(lines[j]) || lines[j] === '')) j++
      out.push(lines.slice(i, j + 1).join('\n').trim())
      i = j
    } else if (/^(Error|ERROR|Fatal|FATAL)\b|\bError: /.test(lines[i]) && !out.some((e) => e.includes(lines[i]))) {
      out.push(lines[i].trim())
    }
  }
  return out.slice(0, 20)
}

function buildCommand(target: HeadlessTarget, binary: string, runner: string, input: HeadlessTestInput): { args: string[] } | { error: string } {
  const { manifest, toolDir, toolId } = input
  if (target.host === 'houdini') return { args: [runner, toolDir] }
  if (target.host === 'blender') {
    const file = typeof manifest.fileName === 'string' ? manifest.fileName : `${toSnake(toolId)}.py`
    const p = join(toolDir, file)
    if (!existsSync(p)) return { error: `The add-on file "${file}" was not found in the tool folder.` }
    return { args: ['--background', '--factory-startup', '--python-exit-code', '1', '--python', runner, '--', p] }
  }
  // Cinema 4D: .pyp for plugins, <id>.py for scripts.
  const ext = manifest.toolType === 'c4d_plugin' ? '.pyp' : '.py'
  const main = readdirSync(toolDir).find((f) => f === `${toolId}${ext}`) ?? readdirSync(toolDir).find((f) => f.endsWith(ext))
  if (!main) return { error: `No ${ext} file found in the tool folder.` }
  return { args: [runner, join(toolDir, main)] }
}

/** Run a tool headless. Never throws: problems come back as { available: false, message } or ok: false. */
export async function runHeadlessTest(input: HeadlessTestInput): Promise<HeadlessTestResult> {
  const target = headlessTargetFor(input.manifest)
  if (!target) {
    return {
      available: false,
      message: 'test_tool can only run Houdini, Blender and Cinema 4D tools headless. Use validate_tool for the static checks, then dev_install and try it in the app.',
    }
  }
  const binary = input.binaryOverride ?? findHeadlessBinary(target, input.installs)
  if (!binary) {
    return {
      available: false,
      host: target.host,
      message: `${target.binary} was not found (no detected ${target.host} install contains it and it is not on PATH${target.host === 'houdini' ? ' or $HFS' : ''}). Use validate_tool for the static checks, then dev_install and try it in the app.`,
    }
  }

  const tmp = mkdtempSync(join(tmpdir(), 'hub-headless-'))
  const runnerPath = join(tmp, 'runner.py')
  writeFileSync(runnerPath, target.host === 'houdini' ? HOUDINI_RUNNER : target.host === 'blender' ? BLENDER_RUNNER : C4D_RUNNER)
  try {
    const cmd = buildCommand(target, binary, runnerPath, input)
    if ('error' in cmd) return { available: true, ok: false, host: target.host, binary, message: cmd.error }

    const timeoutMs = Math.min(Math.max(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1_000), MAX_TIMEOUT_MS)
    const res = await new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean; spawnError?: string }>((resolve) => {
      let stdout = ''
      let stderr = ''
      let timedOut = false
      let settled = false
      const done = (r: { code: number | null; spawnError?: string }): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ ...r, stdout, stderr, timedOut })
      }
      const child = spawn(binary, cmd.args, { cwd: input.toolDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const timer = setTimeout(() => {
        timedOut = true
        child.kill()
      }, timeoutMs)
      child.stdout.on('data', (d: Buffer) => {
        if (stdout.length < OUTPUT_CAP * 2) stdout += d.toString('utf-8')
      })
      child.stderr.on('data', (d: Buffer) => {
        if (stderr.length < OUTPUT_CAP * 2) stderr += d.toString('utf-8')
      })
      child.on('error', (err) => done({ code: null, spawnError: err.message }))
      child.on('close', (code) => done({ code }))
    })

    if (res.spawnError) return { available: false, host: target.host, binary, message: `Could not start ${binary}: ${res.spawnError}` }
    const errors = extractErrors(`${res.stdout}\n${res.stderr}`)
    const marker = /TOOLS_HUB_TEST FAILED/.test(res.stdout)
    return {
      available: true,
      ok: res.code === 0 && !res.timedOut && !marker && errors.every((e) => !e.startsWith('Traceback')),
      host: target.host,
      binary,
      exitCode: res.code,
      timedOut: res.timedOut || undefined,
      stdout: cap(res.stdout),
      stderr: cap(res.stderr),
      errors,
      ...(res.timedOut ? { message: `Timed out after ${Math.round(timeoutMs / 1000)}s and was stopped.` } : {}),
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

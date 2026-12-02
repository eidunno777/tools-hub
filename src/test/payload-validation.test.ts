import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { TOOL_KINDS, buildStarterFiles } from '../shared/tool-kinds'
import { checkPythonFile, findPython, lintExtendScript, tokenize, validatePayload } from '../main/services/payload-validation'
import { extractErrors, findHeadlessBinary, headlessTargetFor, runHeadlessTest } from '../main/services/headless-test'

const rules = (src: string): string[] => lintExtendScript(src).map((f) => `${f.severity}:${f.rule}`)

describe('ES3 lint', () => {
  it('flags modern syntax', () => {
    const src = [
      'let a = 1;',
      'const b = 2;',
      'var f = (x) => x * 2;',
      'var s = `hi ${a}`;',
      'class Foo {}',
      'var {x} = obj;',
      'for (var i of list) {}',
      'foo(...args);',
      'var y = a ?? b;',
      'var z = a?.b;',
    ].join('\n')
    expect(rules(src)).toEqual(
      expect.arrayContaining([
        'error:let', 'warning:const', 'error:arrow', 'error:template', 'error:class', 'error:destructuring', 'error:for-of', 'error:spread', 'error:optional',
      ])
    )
  })

  it('reports line numbers', () => {
    const found = lintExtendScript('var a = 1;\nvar b = 2;\nlet c = 3;\n')
    expect(found.map((f) => [f.rule, f.line])).toEqual([['let', 3]])
  })

  it('ignores strings, comments, regexes and member names', () => {
    const src = [
      '// let x = 1; const y = () => 2;',
      '/* class A {} `tpl` */',
      'var s = "let a = `b` => c; const";',
      "var t = 'class X {}';",
      'var r = /let (\\d+) => `/g;',
      'var o = { let: 1, class: 2 };',
      'obj.let = obj.const;',
      'var n = a / b / c;',
    ].join('\n')
    expect(lintExtendScript(src)).toEqual([])
  })

  it('warns about library calls ExtendScript lacks', () => {
    const found = lintExtendScript('var a = list.map(f); var j = JSON.stringify(a); var k = Object.keys(o); list.forEach(g);').map((f) => f.rule)
    expect(found).toEqual(expect.arrayContaining(['es5-method', 'json', 'es5-builtin']))
    expect(lintExtendScript('var a = list.map(f);').every((f) => f.severity === 'warning')).toBe(true)
  })

  it('warns about trailing commas but not other commas', () => {
    expect(rules('var a = [1, 2,];')).toEqual(['warning:trailing-comma'])
    expect(rules('var a = [1, 2]; foo(a, b);')).toEqual([])
  })

  it('accepts every starter .jsx file', () => {
    for (const kind of TOOL_KINDS) {
      for (const f of buildStarterFiles(kind, { id: 'x-tool', name: 'X Tool', description: 'd', author: 'a' })) {
        if (f.path.endsWith('.jsx')) expect(lintExtendScript(f.content), `${kind.key}/${f.path}`).toEqual([])
      }
    }
  })

  it('tokenizes template literals with nested braces as one token', () => {
    expect(tokenize('var s = `a ${ {b: 1}.b } c`; var t = 1;').filter((t) => t.type === 'template')).toHaveLength(1)
  })
})

describe('validatePayload', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hub-payload-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('lints .jsx files and aggregates repeats', () => {
    writeFileSync(join(dir, 'a.jsx'), 'let a = 1;\nlet b = 2;\nvar c = () => 1;\n')
    writeFileSync(join(dir, 'ignored.js'), 'let a = 1;\n')
    const r = validatePayload(dir, { toolType: 'jsx_script' })
    expect(r.errors).toHaveLength(2)
    expect(r.errors.find((e) => e.includes('"let"'))).toContain('a.jsx:1')
    expect(r.errors.find((e) => e.includes('"let"'))).toContain('2 occurrences')
    expect(r.checks.extendScript).toBe(1)
  })

  it('warns while a Cinema 4D plugin keeps the template plugin id', () => {
    writeFileSync(join(dir, 'p.pyp'), 'PLUGIN_ID = 1000001\n')
    const r = validatePayload(dir, { toolType: 'c4d_plugin' })
    expect(r.warnings.join('\n')).toContain('template plugin id 1000001')
    writeFileSync(join(dir, 'p.pyp'), 'PLUGIN_ID = 1065432\n')
    expect(validatePayload(dir, { toolType: 'c4d_plugin' }).warnings).toEqual([])
    // Other tool types are not checked for it.
    writeFileSync(join(dir, 'p.pyp'), 'PLUGIN_ID = 1000001\n')
    expect(validatePayload(dir, { toolType: 'c4d_script' }).warnings).toEqual([])
  })

  it('reports Python syntax errors when Python is installed, and skips quietly otherwise', () => {
    writeFileSync(join(dir, 'bad.py'), 'def f(:\n    pass\n')
    writeFileSync(join(dir, 'good.py'), 'def f():\n    return 1\n')
    const r = validatePayload(dir, {})
    if (findPython()) {
      expect(r.errors).toHaveLength(1)
      expect(r.errors[0]).toContain('bad.py')
      expect(r.errors[0]).toContain('Python syntax error')
      expect(checkPythonFile(join(dir, 'good.py'))).toBeNull()
    } else {
      expect(r.errors).toEqual([])
      expect(r.checks.python).toBe('skipped (no python found)')
    }
  })
})

describe('headless test', () => {
  it('maps tool types to headless hosts', () => {
    expect(headlessTargetFor({ toolType: 'houdini_package' })?.binary).toBe('hython')
    expect(headlessTargetFor({ toolType: 'c4d_plugin' })?.binary).toBe('c4dpy')
    expect(headlessTargetFor({ toolType: 'host_tool', host: 'blender', target: 'addons' })?.binary).toBe('blender')
    expect(headlessTargetFor({ toolType: 'jsx_script' })).toBeNull()
    expect(headlessTargetFor({ toolType: 'host_tool', host: 'unreal', target: 'python' })).toBeNull()
  })

  it('says so when the host has no headless mode or the binary is missing', async () => {
    const none = await runHeadlessTest({ toolId: 'x', toolDir: tmpdir(), manifest: { toolType: 'jsx_script' }, installs: [] })
    expect(none.available).toBe(false)
    expect(none.message).toContain('Houdini, Blender and Cinema 4D')

    const saved = { PATH: process.env.PATH, HFS: process.env.HFS }
    process.env.PATH = ''
    delete process.env.HFS
    try {
      expect(findHeadlessBinary({ host: 'cinema4d', binary: 'c4dpy' }, [])).toBeNull()
      const missing = await runHeadlessTest({ toolId: 'x', toolDir: tmpdir(), manifest: { toolType: 'c4d_script' }, installs: [] })
      expect(missing.available).toBe(false)
      expect(missing.message).toContain('c4dpy was not found')
    } finally {
      process.env.PATH = saved.PATH
      if (saved.HFS !== undefined) process.env.HFS = saved.HFS
    }
  })

  it('finds the binary inside a detected install', () => {
    const root = mkdtempSync(join(tmpdir(), 'hub-bin-'))
    try {
      const bin = join(root, process.platform === 'win32' ? 'c4dpy.exe' : 'c4dpy')
      writeFileSync(bin, '')
      expect(findHeadlessBinary({ host: 'cinema4d', binary: 'c4dpy' }, [{ name: 'C4D', year: '2024', path: root }])).toBe(bin)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('runs a tool with whatever interpreter binary it is given and reports output and tracebacks', async () => {
    const py = findPython()
    if (!py || py.args.length) return // needs a plain "python" executable to stand in for c4dpy
    const root = mkdtempSync(join(tmpdir(), 'hub-run-'))
    try {
      mkdirSync(join(root, 'tool'))
      writeFileSync(join(root, 'tool', 'good.py'), 'print("hello from tool")\n')
      const ok = await runHeadlessTest({
        toolId: 'good', toolDir: join(root, 'tool'), manifest: { toolType: 'c4d_script' }, installs: [], binaryOverride: py.cmd,
      })
      expect(ok.ok).toBe(true)
      expect(ok.stdout).toContain('hello from tool')

      writeFileSync(join(root, 'tool', 'good.py'), 'raise ValueError("boom")\n')
      const bad = await runHeadlessTest({
        toolId: 'good', toolDir: join(root, 'tool'), manifest: { toolType: 'c4d_script' }, installs: [], binaryOverride: py.cmd,
      })
      expect(bad.ok).toBe(false)
      expect(bad.errors?.join('\n')).toContain('ValueError: boom')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('extracts tracebacks', () => {
    expect(extractErrors('ok\nTraceback (most recent call last):\n  File "x", line 1\nValueError: no\nmore')[0]).toContain('ValueError: no')
  })
})

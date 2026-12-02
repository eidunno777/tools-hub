import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { parseAgentLine, plain } from '../main/services/host-research'
import { checkPaths } from '../main/hosts/host-discovery'
import { validateHostDef, hostDefToKinds } from '../shared/host-defs'
import { buildHostPrompt } from '../shared/ai-spec'

describe('parseAgentLine', () => {
  it('reads Claude Code stream-json tool calls, text and the final result', () => {
    const call = parseAgentLine(
      JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Looking' }, { type: 'tool_use', name: 'mcp__tools-hub__find_app', input: {} }] },
      })
    )
    expect(call).toEqual({ tools: ['mcp__tools-hub__find_app'], message: 'Looking' })
    expect(parseAgentLine(JSON.stringify({ type: 'result', result: 'Added Rive', is_error: false }))).toMatchObject({
      final: 'Added Rive',
      failed: false,
    })
  })

  it('reads Codex --json items', () => {
    expect(parseAgentLine(JSON.stringify({ type: 'item.started', item: { type: 'mcp_tool_call', tool: 'check_paths' } })).tools).toEqual([
      'check_paths',
    ])
    expect(parseAgentLine(JSON.stringify({ type: 'item.started', item: { type: 'web_search' } })).tools).toEqual(['web_search'])
    expect(parseAgentLine(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Done' } })).message).toBe('Done')
  })

  it('ignores lines that are not JSON', () => {
    expect(parseAgentLine('warning: something')).toEqual({ tools: [] })
  })
})

it('plain strips markdown from agent replies', () => {
  expect(plain('**Packs** (`.alp`):\n## Done')).toBe('Packs (.alp):\nDone')
})

describe('checkPaths', () => {
  it('reports existence and folder contents', () => {
    const root = mkdtempSync(join(tmpdir(), 'th-check-'))
    mkdirSync(join(root, 'Scripts'))
    writeFileSync(join(root, 'Scripts', 'a.py'), '')
    const [folder, missing, needsInstall] = checkPaths([join(root, 'Scripts'), join(root, 'Nope'), '{installPath}/x'])
    expect(folder).toMatchObject({ exists: true, isFolder: true, contains: ['a.py'] })
    expect(missing.exists).toBe(false)
    expect(needsInstall).toMatchObject({ resolved: null, exists: false })
    expect(checkPaths(['{installPath}/Scripts'], root)[0]).toMatchObject({ exists: true })
  })
})

describe('host notes, docs and setup', () => {
  const base = { id: 'rive', displayName: 'Rive', targets: { scripts: { path: '{home}/Rive/scripts', setup: 'Restart Rive.' } } }

  it('accepts them and uses setup as the kind test hint', () => {
    const def = { ...base, notes: 'Scripts are Luau.', docs: ['https://rive.app/docs'] }
    expect(validateHostDef(def).errors).toEqual([])
    expect(hostDefToKinds(validateHostDef(def).def!)[0].howToTest).toBe('Restart Rive.')
  })

  it('rejects bad values', () => {
    expect(validateHostDef({ ...base, docs: ['not a link'] }).errors.join()).toMatch(/docs/)
    expect(validateHostDef({ ...base, notes: 3 }).errors.join()).toMatch(/notes/)
  })

  it('the unattended prompt tells the agent not to ask and to use the machine tools', () => {
    const p = buildHostPrompt({ appName: 'Rive', unattended: true })
    expect(p).toContain('do not ask questions')
    expect(p).toContain('`find_app`')
    expect(p).toContain('`check_paths`')
  })
})

import { mkdtempSync, writeFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dangerousPathReason } from '../main/hosts/dangerous-paths'
import { allowScripts, forgetAllowedScripts, isScriptAllowed, scriptContentHash } from '../main/services/script-allowlist'
import type { ToolManifest } from '../shared/types'

describe('dangerousPathReason', () => {
  it.each([
    '{appData}/Microsoft/Windows/Start Menu/Programs/Startup',
    'C:\\Windows\\System32\\drivers',
    '{home}/Library/LaunchAgents',
    '/Library/LaunchDaemons/x',
    '/etc/cron.d',
    '{home}/.ssh',
    '{home}/.zshrc',
    '{installPath}/../../evil',
  ])('rejects %s', (p) => expect(dangerousPathReason(p)).not.toBeNull())

  it.each([
    '{installPath}/Scripts',
    '{documents}/Maxon/plugins',
    '{appData}/Blender Foundation/Blender/{version}/scripts/addons',
    '{home}/Library/Application Support/Adobe/Scripts',
  ])('allows %s', (p) => expect(dangerousPathReason(p)).toBeNull())
})

describe('script allowlist', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'allow-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const tool = { id: 't', version: '1.0.0', downloadUrl: '' } as ToolManifest

  it('is keyed to content: editing the scripts asks again', () => {
    const src = join(dir, 'src')
    require('fs').mkdirSync(src)
    writeFileSync(join(src, 'install.bat'), 'echo hi')
    const h1 = scriptContentHash(tool, src)
    expect(isScriptAllowed(dir, 't', h1)).toBe(false)
    allowScripts(dir, 't', h1)
    expect(isScriptAllowed(dir, 't', h1)).toBe(true)
    writeFileSync(join(src, 'install.bat'), 'echo changed')
    expect(isScriptAllowed(dir, 't', scriptContentHash(tool, src))).toBe(false)
    forgetAllowedScripts(dir, 't')
    expect(isScriptAllowed(dir, 't', h1)).toBe(false)
  })
})

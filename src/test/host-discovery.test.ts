import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { suggestHostFolders } from '../main/hosts/host-discovery'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hub-discovery-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('suggestHostFolders', () => {
  it('finds tool-like folders inside a chosen app folder and guesses file vs folder', () => {
    mkdirSync(join(root, 'Resources', 'Scripts'), { recursive: true })
    for (const n of ['a.jsx', 'b.jsx', 'c.jsx']) writeFileSync(join(root, 'Resources', 'Scripts', n), '')
    mkdirSync(join(root, 'Plugins', 'one'), { recursive: true })
    mkdirSync(join(root, 'Docs'), { recursive: true })
    mkdirSync(join(root, 'node_modules', 'Plugins'), { recursive: true })

    const found = suggestHostFolders('Whatever', root)
    const byLabel = Object.fromEntries(found.map((s) => [s.label, s]))
    expect(Object.keys(byLabel).sort()).toEqual(['Plugins', 'Scripts'])
    expect(byLabel.Scripts).toMatchObject({ type: 'file', extension: '.jsx', path: '{installPath}/Resources/Scripts', exists: true })
    expect(byLabel.Plugins).toMatchObject({ type: 'folder', path: '{installPath}/Plugins' })
  })

  it('knows well-known developer tools even when their folders do not exist', () => {
    const found = suggestHostFolders('Cursor')
    expect(found.map((s) => s.path)).toContain('{home}/.cursor/skills')
    expect(found.find((s) => s.label === 'Commands')).toMatchObject({ type: 'file', extension: '.md' })
  })

  it('answers for Ableton from the catalog, with a path per OS and no bundled-program folders', () => {
    const found = suggestHostFolders('Ableton Live')
    expect(found.map((s) => s.label)).toEqual(['Remote Scripts', 'Max Audio Effects', 'Max Instruments', 'Max MIDI Effects'])
    expect(found[0].paths?.windows).toBe('{documents}/Ableton/User Library/Remote Scripts')
    expect(found[0].paths?.mac).toBe('{home}/Music/Ableton/User Library/Remote Scripts')
    expect(found[1]).toMatchObject({ type: 'file', extension: '.amxd' })
  })

  it('returns nothing for an unknown app with nothing on disk', () => {
    expect(suggestHostFolders('zzqxv-not-a-real-app-12345')).toEqual([])
  })
})

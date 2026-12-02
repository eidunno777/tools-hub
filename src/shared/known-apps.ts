/**
 * known-apps.ts — Tools Hub's own knowledge of where popular apps keep their extensible files.
 * This is what lets a user add an app without knowing any folder paths. Extend this list (or let an
 * AI write a `hosts/<id>.json`) to teach the hub about more apps.
 */
import type { HostDef, HostDetectDef, HostTargetDef, PlatformPath } from './host-defs'

export interface KnownApp {
  notes?: string
  docs?: string[]
  id: string
  displayName: string
  icon: string
  /** Matched against the name a user types, lowercased with everything except a-z removed. */
  match: RegExp
  detect: HostDetectDef
  targets: Record<string, HostTargetDef>
}

const md = { type: 'file', extension: '.md' } as const

/** Ableton keeps the User Library in Documents on Windows and in Music on macOS. */
const library = (sub: string): PlatformPath => ({
  windows: `{documents}/Ableton/User Library/${sub}`,
  mac: `{home}/Music/Ableton/User Library/${sub}`,
})

export const KNOWN_APPS: KnownApp[] = [
  {
    id: 'cursor',
    displayName: 'Cursor',
    icon: 'mouse-pointer-2',
    match: /^cursor/,
    detect: { exists: ['{home}/.cursor'] },
    targets: {
      skills: { label: 'Skills', summary: 'Reusable instructions the agent can load.', path: '{home}/.cursor/skills' },
      commands: { label: 'Commands', summary: 'Slash commands.', ...md, path: '{home}/.cursor/commands' },
      subagents: { label: 'Subagents', summary: 'Specialized agents.', ...md, path: '{home}/.cursor/agents' },
    },
  },
  {
    id: 'claude-code',
    displayName: 'Claude Code',
    icon: 'sparkles',
    match: /^claude/,
    detect: { exists: ['{home}/.claude'] },
    targets: {
      skills: { label: 'Skills', summary: 'Reusable instructions the agent can load.', path: '{home}/.claude/skills' },
      commands: { label: 'Commands', summary: 'Slash commands.', ...md, path: '{home}/.claude/commands' },
      subagents: { label: 'Subagents', summary: 'Specialized agents.', ...md, path: '{home}/.claude/agents' },
    },
  },
  {
    id: 'codex',
    displayName: 'Codex',
    icon: 'terminal',
    match: /^codex/,
    detect: { exists: ['{home}/.codex'] },
    targets: {
      skills: { label: 'Skills', summary: 'Reusable instructions the agent can load.', path: '{home}/.codex/skills' },
      prompts: { label: 'Prompts', summary: 'Saved prompts.', ...md, path: '{home}/.codex/prompts' },
    },
  },
  {
    id: 'ableton-live',
    displayName: 'Ableton Live',
    icon: 'music',
    match: /^ableton/,
    notes:
      'Remote Scripts are Python packages run by Live’s embedded Python 3: a folder named after the script with an __init__.py that defines create_instance(c_instance), usually built on the _Framework or ableton.v2 control-surface classes. Max for Live devices are .amxd files saved from Max; build them in Max, Tools Hub only installs them.',
    docs: ['https://help.ableton.com/hc/en-us/articles/209072009-Installing-third-party-remote-scripts', 'https://docs.cycling74.com/max8/vignettes/live_api_overview'],
    detect: {
      exists: {
        windows: ['{documents}/Ableton/User Library', '{appData}/Ableton'],
        mac: ['{home}/Music/Ableton/User Library', '{home}/Library/Preferences/Ableton'],
      },
    },
    targets: {
      'remote-scripts': {
        label: 'Remote Scripts',
        summary: 'Python control-surface scripts for MIDI controllers.',
        path: library('Remote Scripts'),
        setup: 'Restart Live, then choose it as a Control Surface in Settings > Link, Tempo & MIDI.',
      },
      'max-audio-effects': {
        label: 'Max Audio Effects',
        summary: 'Max for Live audio effect devices (.amxd).',
        type: 'file',
        extension: '.amxd',
        binary: true,
        setup: 'Find it in Live’s browser under User Library > Presets (needs Live Suite or Max for Live).',
        path: library('Presets/Audio Effects/Max Audio Effect'),
      },
      'max-instruments': {
        label: 'Max Instruments',
        summary: 'Max for Live instrument devices (.amxd).',
        type: 'file',
        extension: '.amxd',
        binary: true,
        setup: 'Find it in Live’s browser under User Library > Presets (needs Live Suite or Max for Live).',
        path: library('Presets/Instruments/Max Instrument'),
      },
      'max-midi-effects': {
        label: 'Max MIDI Effects',
        summary: 'Max for Live MIDI effect devices (.amxd).',
        type: 'file',
        extension: '.amxd',
        binary: true,
        setup: 'Find it in Live’s browser under User Library > Presets (needs Live Suite or Max for Live).',
        path: library('Presets/MIDI Effects/Max MIDI Effect'),
      },
    },
  },
]

export function knownAppDef(app: KnownApp): HostDef {
  const def: HostDef = { id: app.id, displayName: app.displayName, icon: app.icon, detect: app.detect, targets: app.targets }
  if (app.notes) def.notes = app.notes
  if (app.docs) def.docs = app.docs
  return def
}

export function matchKnownApp(name: string): KnownApp | undefined {
  const n = name.toLowerCase().replace(/[^a-z]/g, '')
  return n ? KNOWN_APPS.find((a) => a.match.test(n)) : undefined
}

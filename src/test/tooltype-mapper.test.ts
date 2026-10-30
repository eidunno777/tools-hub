import { describe, it, expect } from 'vitest'
import { toolTypeToHostTarget } from '../main/hosts/registry'
import type { ToolType } from '../shared/types'

describe('toolTypeToHostTarget', () => {
  const cases: Array<[ToolType, { hostId: string; target: string }]> = [
    ['jsx_script',      { hostId: 'aftereffects', target: 'scripts' }],
    ['cep_extension',   { hostId: 'aftereffects', target: 'cep' }],
    ['ae_preset',       { hostId: 'aftereffects', target: 'presets' }],
    ['ae_template',     { hostId: 'aftereffects', target: 'templates' }],
    ['ae_plugin',       { hostId: 'aftereffects', target: 'plugins' }],
    ['c4d_plugin',      { hostId: 'cinema4d',     target: 'plugins' }],
    ['c4d_script',      { hostId: 'cinema4d',     target: 'scripts' }],
    ['houdini_package', { hostId: 'houdini',      target: 'packages' }],
    ['figma_plugin',    { hostId: 'figma',        target: 'plugin' }],
    ['os_tool',         { hostId: 'os',           target: 'installer' }],
    ['bundle',          { hostId: 'os',           target: 'bundle' }],
  ]

  it.each(cases)('%s → %o', (toolType, expected) => {
    expect(toolTypeToHostTarget(toolType)).toEqual(expected)
  })

  it('returns null for unknown toolType', () => {
    expect(toolTypeToHostTarget('unknown_type' as ToolType)).toBeNull()
  })
})

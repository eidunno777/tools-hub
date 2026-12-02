/**
 * Tests that the manifest JSON Schema correctly accepts valid manifests
 * and rejects manifests missing required fields or using wrong enum values.
 */

import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import Ajv from 'ajv'

let validate: ReturnType<InstanceType<typeof Ajv>['compile']>

beforeAll(() => {
  const schemaPath = join(__dirname, '../../schema/tool.manifest.v1.json')
  const schema = JSON.parse(readFileSync(schemaPath, 'utf-8'))
  const ajv = new Ajv({ allErrors: true, unknownFormats: 'ignore' })
  validate = ajv.compile(schema)
})

const VALID_MANIFEST = {
  id: 'my-ae-script',
  name: 'My AE Script',
  description: 'Does something.',
  category: 'ae',
  toolType: 'jsx_script',
  version: '1.0.0',
  author: 'Test Author',
  downloadUrl: 'https://example.com/file.zip',
  icon: '🎬',
  installDetection: { method: 'file_exists', relativePath: 'MyScript.jsx' },
}

describe('tool.manifest.v1 schema', () => {
  it('accepts a valid manifest', () => {
    expect(validate(VALID_MANIFEST)).toBe(true)
  })

  it('accepts all valid toolType values', () => {
    const types = [
      'jsx_script', 'cep_extension', 'ae_preset', 'ae_template', 'ae_plugin',
      'c4d_plugin', 'c4d_script', 'figma_plugin', 'houdini_package', 'os_tool', 'bundle',
    ]
    for (const t of types) {
      expect(validate({ ...VALID_MANIFEST, toolType: t })).toBe(true)
    }
  })

  it('rejects an unknown toolType', () => {
    expect(validate({ ...VALID_MANIFEST, toolType: 'bad_type' })).toBe(false)
  })

  it('rejects missing required field', () => {
    const { name: _n, ...rest } = VALID_MANIFEST
    expect(validate(rest)).toBe(false)
  })

  it('rejects non-https downloadUrl', () => {
    expect(validate({ ...VALID_MANIFEST, downloadUrl: 'http://insecure.com/file.zip' })).toBe(false)
  })

  it('rejects invalid semver version', () => {
    expect(validate({ ...VALID_MANIFEST, version: 'latest' })).toBe(false)
  })

  it('rejects non-kebab-case id', () => {
    expect(validate({ ...VALID_MANIFEST, id: 'My Script' })).toBe(false)
  })

  it('accepts host_tool with host + target and requires both', () => {
    const m = { ...VALID_MANIFEST, toolType: 'host_tool', host: 'zbrush', target: 'plugins' }
    expect(validate(m)).toBe(true)
    const { target: _t, ...noTarget } = m
    expect(validate(noTarget)).toBe(false)
    expect(validate({ ...m, host: 'Not A Host' })).toBe(false)
    expect(validate({ ...m, host: 'cursor' })).toBe(true) // custom hosts are not enumerated in the schema
  })

  it('accepts optional fields', () => {
    expect(validate({ ...VALID_MANIFEST, isScriptUIPanel: true, minManagerVersion: '1.0.0' })).toBe(true)
  })
})

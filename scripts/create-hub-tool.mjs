#!/usr/bin/env node
/**
 * create-hub-tool — interactive CLI that scaffolds a new tool directory
 * with a valid tool.manifest.json.
 *
 * Usage:
 *   node scripts/create-hub-tool.mjs [output-dir]
 *   npx create-hub-tool [output-dir]
 *
 * Works on Windows, macOS, and Linux (pure Node.js, no extra deps).
 */

import { createInterface } from 'readline'
import { mkdirSync, writeFileSync, existsSync } from 'fs'
import { join, resolve } from 'path'

const rl = createInterface({ input: process.stdin, output: process.stdout })
const ask = (q) => new Promise((res) => rl.question(q, res))
const askDefault = (q, def) => ask(`${q} [${def}]: `).then((v) => v.trim() || def)

// ─── Tool types ──────────────────────────────────────────────────────────────

const TOOL_TYPES = [
  { id: 'jsx_script',      label: 'After Effects script (.jsx)' },
  { id: 'cep_extension',   label: 'After Effects CEP extension' },
  { id: 'ae_preset',       label: 'After Effects preset (.ffx)' },
  { id: 'ae_plugin',       label: 'After Effects plugin' },
  { id: 'c4d_plugin',      label: 'Cinema 4D plugin' },
  { id: 'c4d_script',      label: 'Cinema 4D script' },
  { id: 'houdini_package', label: 'Houdini package' },
  { id: 'figma_plugin',    label: 'Figma plugin (browser install)' },
  { id: 'os_tool',         label: 'OS tool (runs an installer script)' },
  { id: 'bundle',          label: 'Bundle (copies a full directory tree)' },
]

const CATEGORY_MAP = {
  jsx_script:      'ae',
  cep_extension:   'ae',
  ae_preset:       'ae',
  ae_plugin:       'ae',
  c4d_plugin:      'c4d',
  c4d_script:      'c4d',
  houdini_package: 'houdini',
  figma_plugin:    'figma',
  os_tool:         'os',
  bundle:          'os',
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  console.log('\n🛠  create-hub-tool — Tool Manifest Generator\n')

  // 1. Tool type
  console.log('Tool types:')
  TOOL_TYPES.forEach((t, i) => console.log(`  ${(i + 1).toString().padStart(2)}. ${t.label}`))
  const typeIdx = parseInt(await ask('\nSelect type (number): '), 10) - 1
  if (isNaN(typeIdx) || typeIdx < 0 || typeIdx >= TOOL_TYPES.length) {
    console.error('Invalid selection.'); process.exit(1)
  }
  const toolType = TOOL_TYPES[typeIdx].id
  const defaultCategory = CATEGORY_MAP[toolType]

  // 2. Basic info
  const name        = await ask('Tool name: ')
  const id          = await askDefault('Tool id (kebab-case)', toKebab(name))
  const description = await ask('Description (1–2 sentences): ')
  const author      = await ask('Author name: ')
  const version     = await askDefault('Version', '1.0.0')
  const category    = await askDefault('Category', defaultCategory)
  const icon        = await askDefault('Icon (emoji or https URL)', '🛠')

  // 3. Download
  let downloadUrl = ''
  let openUrl     = ''
  if (toolType === 'figma_plugin') {
    openUrl     = await ask('Figma plugin page URL: ')
    downloadUrl = openUrl
  } else {
    downloadUrl = await ask('Download URL (https://...): ')
  }

  // 4. Install detection
  let installDetection = {}
  if (toolType === 'figma_plugin') {
    installDetection = { method: 'custom' }
  } else if (toolType === 'bundle') {
    const installRoot = await ask('Install root (e.g. ~/Applications/MyTool, leave blank to set later): ')
    installDetection = { method: 'folder_exists', relativePath: '.' }
    // Write bundle fields separately
    const manifest = buildManifest({ id, name, description, category, toolType, version, author,
      downloadUrl, icon, installDetection,
      installRoot: installRoot ? { windows: installRoot, mac: installRoot } : undefined })
    await writeOutput(manifest, id)
    return
  } else {
    const method = await askDefault('Detection method', 'file_exists')
    const relPath = await ask('Relative path to detect (e.g. MyScript.jsx): ')
    installDetection = { method, relativePath: relPath }
  }

  // 5. Script UI panel?
  let isScriptUIPanel = undefined
  if (toolType === 'jsx_script') {
    const ans = await askDefault('Install as ScriptUI Panel? (y/n)', 'n')
    isScriptUIPanel = ans.toLowerCase().startsWith('y')
  }

  const manifest = buildManifest({
    id, name, description, category, toolType, version, author,
    downloadUrl, icon, installDetection, openUrl: openUrl || undefined,
    isScriptUIPanel: isScriptUIPanel || undefined,
  })
  await writeOutput(manifest, id)
}

function buildManifest(fields) {
  // Remove undefined/false values for cleanliness
  return Object.fromEntries(
    Object.entries(fields).filter(([, v]) => v !== undefined && v !== false && v !== '')
  )
}

async function writeOutput(manifest, id) {
  const outDir = process.argv[2] ? resolve(process.argv[2]) : resolve(id)
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true })
  const outPath = join(outDir, 'tool.manifest.json')
  writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`\n✅  Written to ${outPath}`)
  console.log(`   Edit ${outPath} to add any remaining optional fields.`)
  console.log(`   See docs/MANIFEST.md for full reference.\n`)
  rl.close()
}

function toKebab(str) {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

main().catch((e) => { console.error(e); process.exit(1) })

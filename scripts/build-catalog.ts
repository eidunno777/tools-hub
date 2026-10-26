import { readdirSync, readFileSync, writeFileSync, existsSync } from 'fs'
import { join, resolve } from 'path'

interface ToolManifest {
  id: string
  name: string
  [key: string]: unknown
}

interface Catalog {
  catalogVersion: string
  generatedAt: string
  remoteCatalogUrl: string
  categories: { id: string; name: string; icon: string; color: string }[]
  tools: ToolManifest[]
}

const CATEGORIES = [
  { id: 'ae', name: 'After Effects', icon: 'film', color: '#9999FF' },
  { id: 'c4d', name: 'Cinema 4D', icon: 'box', color: '#56CCF2' },
  { id: 'figma', name: 'Figma', icon: 'pen-tool', color: '#A259FF' },
  { id: 'houdini', name: 'Houdini', icon: 'box', color: '#FF6A00' },
  { id: 'os', name: 'OS Tools', icon: 'monitor', color: '#4ECDC4' }
]

function findManifests(dir: string, depth = 0, maxDepth = 5): ToolManifest[] {
  const manifests: ToolManifest[] = []
  if (!existsSync(dir) || depth > maxDepth) return manifests

  // Check for manifest in this directory
  const manifestPath = join(dir, 'tool.manifest.json')
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
      manifests.push(manifest)
      console.log(`  Found: ${manifest.name} (${manifest.id})`)
    } catch {
      console.warn(`  Warning: Invalid manifest at ${manifestPath}`)
    }
  }

  // Recurse into subdirectories
  try {
    const entries = readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'out' || entry.name === 'dist') continue
      if (entry.name.endsWith('-template')) continue
      manifests.push(...findManifests(join(dir, entry.name), depth + 1, maxDepth))
    }
  } catch {
    // Skip if can't read directory
  }

  return manifests
}

// Main
const searchDirs = [resolve(__dirname, '../..')]

// Additional directories from command-line args
process.argv.slice(2).forEach((dir) => {
  if (existsSync(dir)) searchDirs.push(resolve(dir))
})

console.log('Building catalog...\nSearching directories:')

const tools: ToolManifest[] = []
for (const dir of searchDirs) {
  console.log(`\n  ${dir}`)
  tools.push(...findManifests(dir))
}

// Deduplicate by id
const unique = new Map<string, ToolManifest>()
for (const tool of tools) {
  if (unique.has(tool.id)) {
    console.log(`  Duplicate tool ID: ${tool.id} - keeping latest`)
  }
  unique.set(tool.id, tool)
}

const catalog: Catalog = {
  catalogVersion: '1.0.0',
  generatedAt: new Date().toISOString(),
  remoteCatalogUrl: '',
  toolsBasePath: {
    windows: 'G:\\My Drive\\Tools\\EWL-Tools-Manager',
    mac: '~/Library/CloudStorage/GoogleDrive-*/My Drive/Tools/EWL-Tools-Manager'
  },
  categories: CATEGORIES,
  tools: Array.from(unique.values())
}

const outputPath = resolve(__dirname, '../catalog.json')
writeFileSync(outputPath, JSON.stringify(catalog, null, 2))

console.log(`\nCatalog built with ${catalog.tools.length} tools`)
console.log(`Output: ${outputPath}`)

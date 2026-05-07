import { readdirSync, existsSync } from 'fs'
import { join } from 'path'
import type { AppVersion, DetectedApps } from '../../shared/types'

function scanDirectory(basePath: string, pattern: RegExp): AppVersion[] {
  if (!existsSync(basePath)) return []

  try {
    return readdirSync(basePath, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
      .map((entry) => {
        const match = entry.name.match(/(\d{4})/)
        return {
          name: entry.name,
          year: match ? match[1] : 'Unknown',
          path: join(basePath, entry.name)
        }
      })
      .sort((a, b) => b.year.localeCompare(a.year))
  } catch {
    return []
  }
}

export function detectApps(): DetectedApps {
  const isWin = process.platform === 'win32'

  const afterEffects: AppVersion[] = []
  const cinema4d: AppVersion[] = []

  if (isWin) {
    afterEffects.push(...scanDirectory('C:\\Program Files\\Adobe', /Adobe After Effects/i))
    cinema4d.push(...scanDirectory('C:\\Program Files\\Maxon', /Cinema 4D/i))
    // Some installs place C4D directly in Program Files
    cinema4d.push(
      ...scanDirectory('C:\\Program Files', /Maxon Cinema 4D/i)
    )
  } else {
    afterEffects.push(...scanDirectory('/Applications', /Adobe After Effects/i))
    cinema4d.push(...scanDirectory('/Applications', /Maxon Cinema 4D/i))
    cinema4d.push(...scanDirectory('/Applications/Maxon', /Cinema 4D/i))
  }

  // Deduplicate C4D by path
  const uniqueC4D = new Map<string, AppVersion>()
  for (const v of cinema4d) uniqueC4D.set(v.path, v)

  return {
    afterEffects,
    cinema4d: Array.from(uniqueC4D.values())
  }
}

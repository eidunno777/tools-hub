import { app } from 'electron'
import { copyFileSync, existsSync } from 'fs'
import { dirname, join } from 'path'
import { HubConfig } from '../../shared/hub.config'

const FILES_TO_CARRY = ['settings.json', 'installs.json']

/**
 * One-time migration: if this profile has no settings yet but an earlier
 * build left a userData folder behind, copy its settings and install ledger
 * so existing installs keep their update tracking.
 */
export function migrateLegacyUserData(): void {
  try {
    const userData = app.getPath('userData')
    if (existsSync(join(userData, 'settings.json'))) return
    const parent = dirname(userData)
    for (const name of HubConfig.legacyUserDataNames) {
      const dir = join(parent, name)
      if (dir === userData || !existsSync(join(dir, 'settings.json'))) continue
      for (const file of FILES_TO_CARRY) {
        const from = join(dir, file)
        if (existsSync(from)) copyFileSync(from, join(userData, file))
      }
      console.log(`[migrate] Copied settings from ${dir}`)
      return
    }
  } catch (err) {
    console.warn('[migrate] Legacy userData migration failed:', err)
  }
}

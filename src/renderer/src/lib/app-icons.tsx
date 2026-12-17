import { useEffect, useState } from 'react'
import type { CategoryInfo, ToolState } from '../../../shared/types'

// Bundled artwork, keyed by category id (file name without extension).
const bundled = import.meta.glob('../assets/app-icons/*.{svg,png}', {
  eager: true,
  query: '?url',
  import: 'default'
}) as Record<string, string>

const BUNDLED_ICONS: Record<string, string> = Object.fromEntries(
  Object.entries(bundled).map(([path, url]) => [path.split('/').pop()!.replace(/\.\w+$/, ''), url])
)

// Icons extracted from installed executables (main process), shared across all AppIcon instances.
let extracted: Record<string, string> = {}
let extractedLoaded: Promise<void> | null = null
const listeners = new Set<() => void>()

function loadExtracted(): void {
  if (extractedLoaded) return
  extractedLoaded = window.api
    .getAppIcons()
    .then((icons) => {
      extracted = icons
      listeners.forEach((l) => l())
    })
    .catch(() => {})
}

function useExtractedIcons(): Record<string, string> {
  const [, bump] = useState(0)
  useEffect(() => {
    const l = () => bump((n) => n + 1)
    listeners.add(l)
    loadExtracted()
    return () => {
      listeners.delete(l)
    }
  }, [])
  return extracted
}

const INITIALS: Record<string, string> = {
  ae: 'Ae',
  aftereffects: 'Ae',
  c4d: 'C4D',
  cinema4d: 'C4D',
  houdini: 'Hd',
  figma: 'Fg',
  os: 'OS',
  photoshop: 'Ps',
  illustrator: 'Ai',
  premiere: 'Pr',
  blender: 'Bl',
  unreal: 'Ue',
  unity: 'Un',
  cavalry: 'Cv',
  zbrush: 'Zb',
  touchdesigner: 'TD',
  nuke: 'Nk'
}

/** Overrides for categories that would otherwise fall back to the neutral grey. */
const BRAND_COLORS: Record<string, string> = {
  photoshop: '#31A8FF',
  illustrator: '#FF9A00',
  premiere: '#9999FF',
  blender: '#EA7600',
  unreal: '#B0B0B0',
  unity: '#DDDDDD',
  cavalry: '#F25C54',
  zbrush: '#E5E5E5',
  touchdesigner: '#F5C518',
  nuke: '#FFC20E'
}

const NEUTRAL = '#888888'

export function appColor(category: Pick<CategoryInfo, 'id' | 'color'>): string {
  if (category.color && category.color.toLowerCase() !== NEUTRAL) return category.color
  return BRAND_COLORS[category.id] ?? NEUTRAL
}

function appInitials(category: Pick<CategoryInfo, 'id' | 'name'>): string {
  return INITIALS[category.id] ?? category.name.slice(0, 2)
}

export function AppIcon({
  category,
  size = 36
}: {
  category: Pick<CategoryInfo, 'id' | 'name' | 'color'>
  size?: number
}) {
  const icons = useExtractedIcons()
  const color = appColor(category)
  const text = appInitials(category)
  const src = BUNDLED_ICONS[category.id] ?? icons[category.id]
  if (src) {
    return (
      <img
        src={src}
        alt={category.name}
        width={size}
        height={size}
        draggable={false}
        className="rounded-lg shrink-0 object-contain select-none"
        style={{ width: size, height: size }}
      />
    )
  }
  return (
    <span
      className="flex items-center justify-center rounded-lg font-semibold shrink-0 select-none"
      style={{
        width: size,
        height: size,
        backgroundColor: color + '20',
        color,
        border: `1px solid ${color}30`,
        fontSize: size * (text.length > 2 ? 0.3 : 0.38)
      }}
    >
      {text}
    </span>
  )
}

export function isToolInstalled(ts: ToolState): boolean {
  const ok = (s?: string) => s === 'installed' || s === 'update_available'
  if (ok(ts.installStatus)) return true
  if (ts.tool.requiresAppVersion && ts.versionStatus) {
    return Object.values(ts.versionStatus).some(ok)
  }
  return false
}

// Adobe apps first (in suite order), other apps keep catalog order, OS tools always last.
const ADOBE_ORDER = ['ae', 'photoshop', 'illustrator', 'premiere']

export function sortCategories<T extends { id: string }>(categories: T[]): T[] {
  const rank = (id: string): number => {
    if (id === 'os') return 2
    return ADOBE_ORDER.includes(id) ? 0 : 1
  }
  return categories
    .map((c, i) => ({ c, i }))
    .sort((a, b) => {
      const r = rank(a.c.id) - rank(b.c.id)
      if (r) return r
      if (rank(a.c.id) === 0) return ADOBE_ORDER.indexOf(a.c.id) - ADOBE_ORDER.indexOf(b.c.id)
      return a.i - b.i
    })
    .map((x) => x.c)
}

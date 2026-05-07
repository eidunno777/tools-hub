import {
  Sparkles,
  Search,
  FolderOpen,
  FolderPlus,
  Zap,
  Camera,
  Monitor,
  Film,
  Box,
  PenTool,
  FileText,
  type LucideIcon
} from 'lucide-react'

const iconMap: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  search: Search,
  folder: FolderOpen,
  'folder-plus': FolderPlus,
  zap: Zap,
  camera: Camera,
  monitor: Monitor,
  film: Film,
  box: Box,
  'pen-tool': PenTool,
  file: FileText
}

export function getIcon(name: string): LucideIcon {
  return iconMap[name] || FileText
}

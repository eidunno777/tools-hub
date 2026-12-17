import { useState } from 'react'
import { Upload, HardDrive, Users, Github, Pencil } from 'lucide-react'
import type { ToolManifest } from '../../../shared/types'
import { PublishModal } from './PublishModal'
import { useAuthoring } from '../hooks/authoring-context'

/** "Published" marker for a clean workspace tool. Draft/changed states are the Publish button itself. */
export function DraftBadge({ tool }: { tool: ToolManifest }) {
  const { canPublish } = useAuthoring()
  if (tool._sourceType !== 'workspace' || !canPublish) return null
  if (tool._publishedVersion === undefined || tool._dirty) return null
  return (
    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
      Published
    </span>
  )
}
const CHIP = 'inline-flex shrink-0 items-center gap-1 text-[10px] px-1.5 py-0.5 rounded border max-w-[9rem]'

/** Where a tool comes from: your workspace, a team library, or a GitHub repo. */
export function SourceChip({ tool }: { tool: ToolManifest }) {
  const label = tool._sourceLabel
  if (tool._sourceType === 'workspace') {
    return (
      <span
        className={`${CHIP} bg-white/[0.04] text-white/50 border-white/10`}
        title={`In My Tools${tool._toolDir ? ` (${tool._toolDir})` : ''}. Private to you until you publish it to a team library.`}
      >
        <HardDrive size={9} className="shrink-0" /> <span className="truncate">My tools</span>
      </span>
    )
  }
  if (tool._sourceType === 'folder') {
    return (
      <span
        className={`${CHIP} bg-white/[0.04] text-white/50 border-white/10`}
        title={`Synced from the team library "${label}"${tool._toolDir ? ` (${tool._toolDir})` : ''}. To change it, edit the original in its author's My Tools and publish again.`}
      >
        <Users size={9} className="shrink-0" /> <span className="truncate">{label}</span>
      </span>
    )
  }
  if (tool._sourceType === 'github') {
    return (
      <span
        className={`${CHIP} bg-white/[0.04] text-white/50 border-white/10`}
        title={`From the GitHub repo ${label}.`}
      >
        <Github size={9} className="shrink-0" /> <span className="truncate">{label}</span>
      </span>
    )
  }
  return null
}

/** Pencil that opens "Edit with AI". Appears on hover for workspace and shared-folder tools. */
export function EditButton({ tool }: { tool: ToolManifest }) {
  const { editTool } = useAuthoring()
  if ((tool._sourceType !== 'workspace' && tool._sourceType !== 'folder') || !tool._toolDir) return null
  return (
    <button
      onClick={() => editTool(tool.id)}
      title="Edit with AI"
      aria-label={`Edit ${tool.name} with AI`}
      className="shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-md text-white/40 hover:text-white hover:bg-white/10 opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer"
    >
      <Pencil size={13} />
    </button>
  )
}

/** Publish pill, shown only when a team library exists and the tool has unpublished work. */
export function PublishButton({ tool }: { tool: ToolManifest }) {
  const [publishing, setPublishing] = useState(false)
  const { canPublish } = useAuthoring()
  if (tool._sourceType !== 'workspace') return null
  const isDraft = tool._publishedVersion === undefined
  if (!isDraft && !tool._dirty) return null
  // With no team library yet, a draft still offers the way in: the modal opens the folder chooser first.
  if (!canPublish && !isDraft) return null

  return (
    <>
      <button
        onClick={() => setPublishing(true)}
        title={
          isDraft
            ? canPublish
              ? 'Not published yet. Copy this tool to your team library so teammates (or your other computers) get it.'
              : 'Pick a folder teammates (or your other computers) can see, then copy this tool into it.'
            : `Changed since v${tool._publishedVersion}. Publish the update to your team library.`
        }
        className="shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-blue-500/15 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/25 transition-colors cursor-pointer"
      >
        <Upload size={10} />
        <span>{canPublish ? 'Publish' : 'Share with team…'}</span>
      </button>
      {publishing && <PublishModal tool={tool} onClose={() => setPublishing(false)} />}
    </>
  )
}
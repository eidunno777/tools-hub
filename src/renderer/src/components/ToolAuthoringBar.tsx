import { useState } from 'react'
import { Upload, Link2, HardDrive, Users, Github } from 'lucide-react'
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

/** Where a tool comes from: your workspace, a shared folder, or a GitHub repo. */
export function SourceChip({ tool }: { tool: ToolManifest }) {
  const label = tool._sourceLabel
  if (tool._sourceType === 'workspace') {
    return (
      <span
        className={`${CHIP} bg-white/[0.04] text-white/50 border-white/10`}
        title={`In your workspace${tool._toolDir ? ` (${tool._toolDir})` : ''}. Private to you until you publish it to a shared folder.`}
      >
        <HardDrive size={9} className="shrink-0" /> <span className="truncate">My workspace</span>
      </span>
    )
  }
  if (tool._sourceType === 'folder') {
    return (
      <span
        className={`${CHIP} bg-sky-500/10 text-sky-300/80 border-sky-500/20`}
        title={`Synced from the shared folder "${label}"${tool._toolDir ? ` (${tool._toolDir})` : ''}. To change it, edit the original in its author's workspace and publish again.`}
      >
        <Users size={9} className="shrink-0" /> <span className="truncate">{label}</span>
      </span>
    )
  }
  if (tool._sourceType === 'github') {
    return (
      <span
        className={`${CHIP} bg-purple-500/10 text-purple-300/80 border-purple-500/20`}
        title={`From the GitHub repo ${label}.`}
      >
        <Github size={9} className="shrink-0" /> <span className="truncate">{label}</span>
      </span>
    )
  }
  return null
}

/** Shown when the installed copy is a live link to the workspace source. */
export function LiveLinkBadge({ linked }: { linked?: boolean }) {
  if (!linked) return null
  return (
    <span
      className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-300 border border-violet-500/20"
      title="Installed as a live link: edits in your workspace show up in the host without reinstalling."
    >
      <Link2 size={9} /> Live link
    </span>
  )
}

/** Publish pill, shown only when a shared folder exists and the tool has unpublished work. */
export function PublishButton({ tool }: { tool: ToolManifest }) {
  const [publishing, setPublishing] = useState(false)
  const { canPublish } = useAuthoring()
  if (tool._sourceType !== 'workspace' || !canPublish) return null
  const isDraft = tool._publishedVersion === undefined
  if (!isDraft && !tool._dirty) return null

  return (
    <>
      <button
        onClick={() => setPublishing(true)}
        title={
          isDraft
            ? 'Not published yet. Copy this tool to your shared folder so teammates (or your other computers) get it.'
            : `Changed since v${tool._publishedVersion}. Publish the update to your shared folder.`
        }
        className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-500/15 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/25 transition-colors cursor-pointer"
      >
        <Upload size={10} />
        <span>Publish</span>
      </button>
      {publishing && <PublishModal tool={tool} onClose={() => setPublishing(false)} />}
    </>
  )
}
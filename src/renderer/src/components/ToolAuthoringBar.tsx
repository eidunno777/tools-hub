import { useState } from 'react'
import { FolderOpen, Upload, Pencil, CircleDot, Link2 } from 'lucide-react'
import type { ToolManifest } from '../../../shared/types'
import { PublishModal } from './PublishModal'
import { useAuthoring } from '../hooks/authoring-context'

/** "Draft" / "Changed since publish" badges shown next to a workspace tool's name. */
export function DraftBadge({ tool }: { tool: ToolManifest }) {
  const { canPublish } = useAuthoring()
  // Publish state only means something when there is somewhere to publish to.
  if (tool._sourceType !== 'workspace' || !canPublish) return null
  if (tool._publishedVersion === undefined) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20">
        <Pencil size={9} /> Draft
      </span>
    )
  }
  if (tool._dirty) {
    return (
      <span
        className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20"
        title={`Last published as v${tool._publishedVersion}`}
      >
        <CircleDot size={9} /> Changed since publish
      </span>
    )
  }
  return (
    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
      Published
    </span>
  )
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

const BTN =
  'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-xs text-white/50 hover:bg-white/10 hover:text-white/80 hover:border-white/20 transition-colors cursor-pointer'

/** Publish / open-folder actions for a tool in the workspace. */
export function ToolAuthoringBar({ tool }: { tool: ToolManifest }) {
  const [publishing, setPublishing] = useState(false)
  const { canPublish } = useAuthoring()
  if (tool._sourceType !== 'workspace') return null

  const needsPublish = tool._publishedVersion === undefined || tool._dirty

  return (
    <>
      <div className="mt-2 ml-14 flex flex-wrap gap-1.5">
          <button
            onClick={() => setPublishing(true)}
            title={
              canPublish
                ? 'Copy this tool to your shared folder so teammates (or your other computers) get it'
                : 'Share this tool: choose a shared folder to publish it to'
            }
            className={
              canPublish && needsPublish
                ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-500/15 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/25 transition-colors cursor-pointer'
                : BTN
            }
          >
            <Upload size={10} />
            <span>Publish</span>
          </button>
        <button onClick={() => window.api.openToolFolder(tool.id)} className={BTN} title="Open the tool folder">
          <FolderOpen size={10} />
          <span>Open folder</span>
        </button>
      </div>
      {publishing && <PublishModal tool={tool} onClose={() => setPublishing(false)} />}
    </>
  )
}

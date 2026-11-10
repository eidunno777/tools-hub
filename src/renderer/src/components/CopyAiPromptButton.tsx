import type { ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { buildChatPrompt } from '../../../shared/ai-spec'

interface Props {
  kindKey?: string
  hostId?: string
  toolName?: string
  description?: string
  label?: string
  /** Visually primary. */
  primary?: boolean
  subtle?: boolean
  disabled?: boolean
  icon?: ReactNode
  onCopied?: () => void
}

/** Copies the one prompt that works in any AI app (MCP agent, file-capable agent or chat). */
export function CopyAiPromptButton({ kindKey, hostId, toolName, description, label, primary, subtle, disabled, icon, onCopied }: Props) {
  const copy = async () => {
    try {
      const workspacePath = (await window.api.getSettings()).workspacePath
      await navigator.clipboard.writeText(buildChatPrompt({ kindKey, hostId, toolName, description, workspacePath }))
      toast.success('Prompt copied. Paste it into your AI app.')
      onCopied?.()
    } catch {
      toast.error('Could not copy to the clipboard')
    }
  }

  return (
    <button
      onClick={copy}
      disabled={disabled}
      className={
        primary
          ? 'flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30 disabled:opacity-40'
          : subtle
            ? 'flex items-center gap-1.5 text-xs text-white/40 hover:text-white/70 transition-colors'
            : 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] text-xs text-white/70 hover:bg-white/10'
      }
      title="Copy a prompt for Cursor, Claude, ChatGPT or any AI app"
    >
      {icon ?? <Copy size={12} />}
      {label ?? 'Copy AI prompt'}
    </button>
  )
}

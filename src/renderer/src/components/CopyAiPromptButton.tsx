import type { ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { buildChatPrompt } from '../../../shared/ai-spec'

interface Props {
  kindKey?: string
  hostId?: string
  toolName?: string
  description?: string
  subtle?: boolean
  icon?: ReactNode
}

/** Copies a self-contained prompt for chat-only AI apps (ChatGPT, Claude.ai). */
export function CopyAiPromptButton({ kindKey, hostId, toolName, description, subtle, icon }: Props) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(buildChatPrompt({ kindKey, hostId, toolName, description }))
      toast.success('AI prompt copied. Paste it into ChatGPT or Claude, then drop the result onto Tools Hub.')
    } catch {
      toast.error('Could not copy to the clipboard')
    }
  }

  return (
    <button
      onClick={copy}
      className={
        subtle
          ? 'flex items-center gap-1.5 text-xs text-white/40 hover:text-white/70 transition-colors'
          : 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] text-xs text-white/70 hover:bg-white/10'
      }
      title="Copy a prompt for ChatGPT, Claude.ai or any chat AI"
    >
      {icon ?? <Copy size={12} />}
      Copy AI prompt
    </button>
  )
}

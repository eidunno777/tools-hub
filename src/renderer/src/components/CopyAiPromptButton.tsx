import type { ReactNode } from 'react'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { buildAgentPrompt, buildChatPrompt } from '../../../shared/ai-spec'

interface Props {
  kindKey?: string
  hostId?: string
  toolName?: string
  description?: string
  /** Prompt for an MCP-connected agent (builds and installs directly) instead of a chat app. */
  agent?: boolean
  label?: string
  /** Visually primary. */
  primary?: boolean
  subtle?: boolean
  icon?: ReactNode
}

/** Copies a self-contained prompt for chat-only AI apps (ChatGPT, Claude.ai). */
export function CopyAiPromptButton({ kindKey, hostId, toolName, description, agent, label, primary, subtle, icon }: Props) {
  const copy = async () => {
    try {
      const opts = { kindKey, hostId, toolName, description }
      await navigator.clipboard.writeText(agent ? buildAgentPrompt(opts) : buildChatPrompt(opts))
      toast.success(agent ? 'Prompt copied. Paste it into your connected AI app.' : 'Prompt copied. Paste it into ChatGPT or Claude, then drop the result onto Tools Hub.')
    } catch {
      toast.error('Could not copy to the clipboard')
    }
  }

  return (
    <button
      onClick={copy}
      className={
        primary
          ? 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-500/20 border border-blue-500/30 text-xs text-blue-300 hover:bg-blue-500/30'
          : subtle
          ? 'flex items-center gap-1.5 text-xs text-white/40 hover:text-white/70 transition-colors'
          : 'flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] text-xs text-white/70 hover:bg-white/10'
      }
      title="Copy a prompt for ChatGPT, Claude.ai or any chat AI"
    >
      {icon ?? <Copy size={12} />}
      {label ?? 'Copy AI prompt'}
    </button>
  )
}

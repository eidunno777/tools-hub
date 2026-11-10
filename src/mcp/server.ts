/**
 * Tools Hub MCP server (stdio). Launched by an AI app as
 *   <Tools Hub binary> out/main/mcp-server.js    with ELECTRON_RUN_AS_NODE=1
 * so no separate Node install is needed. Speaks newline-delimited JSON-RPC.
 * Never write to stdout except protocol messages.
 */
import { createInterface } from 'readline'
import { createBridgeClient } from '../main/services/mcp-bridge'
import { defaultUserDataDir, handleRpc } from '../main/services/mcp-core'

const userDataDir = process.env.TOOLS_HUB_USER_DATA || defaultUserDataDir()
const deps = { userDataDir, bridge: createBridgeClient(userDataDir) }

function send(msg: unknown): void {
  process.stdout.write(JSON.stringify(msg) + '\n')
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
const pending = new Set<Promise<void>>()

rl.on('line', (line) => {
  if (!line.trim()) return
  const work = (async () => {
    let msg
    try {
      msg = JSON.parse(line)
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    // Batches are not part of the MCP transport, but tolerate them.
    const batch = Array.isArray(msg) ? msg : [msg]
    for (const m of batch) {
      if (!m || typeof m.method !== 'string') continue
      try {
        const res = await handleRpc(deps, m)
        if (res) send(res)
      } catch (err) {
        if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: (err as Error).message } })
      }
    }
  })()
  pending.add(work)
  void work.finally(() => pending.delete(work))
})

// Let in-flight requests finish before exiting when the client closes stdin.
rl.on('close', () => {
  void Promise.allSettled([...pending]).then(() => process.exit(0))
})

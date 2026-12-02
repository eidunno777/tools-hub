import { spawn } from 'child_process'
import type { McpServerEntry } from './mcp-config'
import type { McpVerifyResult } from '../../shared/authoring-types'

/**
 * Launch the server exactly as an AI app would (command + args + env), run the MCP handshake and
 * list its tools. Proves the written entry actually starts, not just that it is in a config file.
 */
export function verifyMcpServer(entry: McpServerEntry, timeoutMs = 10000): Promise<McpVerifyResult> {
  return new Promise((resolve) => {
    let settled = false
    let buf = ''
    let stderr = ''

    const child = spawn(entry.command, entry.args, {
      env: { ...process.env, ...entry.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    })

    const finish = (r: McpVerifyResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.kill()
      resolve(r)
    }
    const timer = setTimeout(() => finish({ ok: false, error: 'The server did not respond in time.' }), timeoutMs)

    child.on('error', (e) => finish({ ok: false, error: `Could not start the server: ${e.message}` }))
    child.on('exit', (code) =>
      finish({ ok: false, error: `The server exited (code ${code}).${stderr.trim() ? ` ${stderr.trim().slice(0, 200)}` : ''}` })
    )
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString()
    })
    child.stdout.on('data', (d: Buffer) => {
      buf += d.toString()
      let nl: number
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        try {
          const msg = JSON.parse(line) as { id?: number; result?: { tools?: unknown[] }; error?: { message?: string } }
          if (msg.error) return finish({ ok: false, error: msg.error.message ?? 'The server returned an error.' })
          if (msg.id === 2) return finish({ ok: true, toolCount: msg.result?.tools?.length ?? 0 })
        } catch {
          /* ignore non-JSON output */
        }
      }
    })

    const send = (m: object): void => {
      child.stdin.write(JSON.stringify(m) + '\n')
    }
    child.stdin.on('error', () => undefined)
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'tools-hub-verify', version: '1.0.0' } } })
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  })
}

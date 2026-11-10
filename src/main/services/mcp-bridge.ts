import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { createConnection, createServer, type Server } from 'net'
import { randomBytes, timingSafeEqual } from 'crypto'
import { join } from 'path'
import type { BridgeClient } from './mcp-core'

/**
 * Local channel between the headless MCP server (a separate process) and the
 * running Tools Hub app, for actions that need the app: dev install and
 * confirmed publish. Newline-delimited JSON over a named pipe (Windows) or a
 * unix socket (macOS/Linux), guarded by a random token that only lives in a
 * file in the user's own userData folder. Pure Node, no electron import.
 */

export const BRIDGE_INFO_FILE = 'mcp-bridge.json'
/** Touched by the MCP server after it writes files, so the app rescans without waiting for focus. */
export const RESCAN_SIGNAL_FILE = 'rescan.signal'
const NOT_RUNNING = 'Tools Hub is not running. Ask the user to open the app, then try again.'

interface BridgeInfo {
  path: string
  token: string
  pid: number
}

export type BridgeHandler = (params: Record<string, unknown>) => Promise<unknown>

export interface RunningBridge {
  close(): void
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export function startBridge(userDataDir: string, handlers: Record<string, BridgeHandler>): RunningBridge {
  const token = randomBytes(32).toString('hex')
  const path =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\tools-hub-mcp-${randomBytes(6).toString('hex')}`
      : join(userDataDir, 'mcp.sock')
  if (process.platform !== 'win32') rmSync(path, { force: true })

  const infoPath = join(userDataDir, BRIDGE_INFO_FILE)
  const server: Server = createServer((socket) => {
    let buf = ''
    socket.setEncoding('utf-8')
    socket.on('error', () => {})
    socket.on('data', (chunk: string) => {
      buf += chunk
      let nl: number
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 1)
        if (line.trim()) void respond(line, socket)
      }
      if (buf.length > 1024 * 1024) socket.destroy() // no legitimate request is this large
    })
  })

  async function respond(line: string, socket: import('net').Socket): Promise<void> {
    let id: unknown = null
    const send = (payload: Record<string, unknown>): void => {
      if (!socket.destroyed) socket.write(JSON.stringify({ id, ...payload }) + '\n')
    }
    try {
      const msg = JSON.parse(line) as { id?: unknown; token?: string; method?: string; params?: Record<string, unknown> }
      id = msg.id ?? null
      if (typeof msg.token !== 'string' || !safeEqual(msg.token, token)) return send({ ok: false, error: 'Unauthorized.' })
      const handler = msg.method ? handlers[msg.method] : undefined
      if (!handler) return send({ ok: false, error: `Unknown method "${String(msg.method)}".` })
      send({ ok: true, result: await handler(msg.params ?? {}) })
    } catch (err) {
      send({ ok: false, error: (err as Error).message })
    }
  }

  server.on('error', (err) => console.warn('[mcp-bridge] server error:', err))
  server.listen(path, () => {
    try {
      if (process.platform !== 'win32') chmodSync(path, 0o600)
      const info: BridgeInfo = { path, token, pid: process.pid }
      writeFileSync(infoPath, JSON.stringify(info), { mode: 0o600 })
    } catch (err) {
      console.warn('[mcp-bridge] could not write bridge info:', err)
    }
  })

  return {
    close() {
      server.close()
      rmSync(infoPath, { force: true })
      if (process.platform !== 'win32') rmSync(path, { force: true })
    },
  }
}

export function createBridgeClient(userDataDir: string): BridgeClient {
  let counter = 0
  return {
    call(method, params, timeoutMs = 60_000) {
      return new Promise((resolve, reject) => {
        const infoPath = join(userDataDir, BRIDGE_INFO_FILE)
        if (!existsSync(infoPath)) return reject(new Error(NOT_RUNNING))
        let info: BridgeInfo
        try {
          info = JSON.parse(readFileSync(infoPath, 'utf-8')) as BridgeInfo
        } catch {
          return reject(new Error(NOT_RUNNING))
        }

        const id = ++counter
        const socket = createConnection(info.path)
        let buf = ''
        let done = false
        const finish = (fn: () => void): void => {
          if (done) return
          done = true
          clearTimeout(timer)
          socket.destroy()
          fn()
        }
        const timer = setTimeout(() => finish(() => reject(new Error('Tools Hub did not answer in time (the user may not have confirmed).'))), timeoutMs)

        socket.setEncoding('utf-8')
        socket.on('connect', () => socket.write(JSON.stringify({ id, token: info.token, method, params }) + '\n'))
        socket.on('error', () => finish(() => reject(new Error(NOT_RUNNING))))
        socket.on('data', (chunk: string) => {
          buf += chunk
          const nl = buf.indexOf('\n')
          if (nl === -1) return
          try {
            const res = JSON.parse(buf.slice(0, nl)) as { ok: boolean; result?: unknown; error?: string }
            finish(() => (res.ok ? resolve(res.result) : reject(new Error(res.error ?? 'Request failed.'))))
          } catch {
            finish(() => reject(new Error('Bad response from Tools Hub.')))
          }
        })
      })
    },
  }
}

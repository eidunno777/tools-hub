// VS Code sets ELECTRON_RUN_AS_NODE=1 in its terminal, which prevents
// electron.exe from initializing as an Electron app. Remove it.
delete process.env.ELECTRON_RUN_AS_NODE

import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        // Second entry: headless MCP server, run with ELECTRON_RUN_AS_NODE=1 (out/main/mcp-server.js).
        input: {
          index: resolve('src/main/index.ts'),
          'mcp-server': resolve('src/mcp/server.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()]
  },
  renderer: {
    resolve: {
      alias: {
        '@': resolve('src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss()]
  }
})

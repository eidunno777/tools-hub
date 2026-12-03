import { app, BrowserWindow, shell } from 'electron'
import { join } from 'path'
import { registerIpcHandlers, redetectHostsIfStale } from './ipc-handlers'
import { migrateLegacyUserData } from './services/legacy-migration'
import { HubConfig } from '../shared/hub.config'

function getIconPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'logo', 'tools-hub-icon.png')
    : join(app.getAppPath(), 'logo', 'tools-hub-icon.png')
}

function createWindow(): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 720,
    height: 900,
    minWidth: 500,
    minHeight: 600,
    title: `${HubConfig.productName} v${app.getVersion()}`,
    show: !app.isPackaged ? true : false,
    autoHideMenuBar: true,
    titleBarStyle: 'hiddenInset',
    icon: getIconPath(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  // Keep the versioned title; otherwise index.html's <title> overwrites it on load.
  mainWindow.on('page-title-updated', (e) => e.preventDefault())

  // Pick up newly installed/removed host app versions when the user comes back to the hub (throttled).
  mainWindow.on('focus', () => void redetectHostsIfStale())

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
    // DEBUG: open DevTools in dev so we can see renderer errors / IPC hangs
    if (!app.isPackaged) mainWindow.webContents.openDevTools({ mode: 'detach' })
  })

  // DEBUG: in dev, force-show the window and open DevTools even if
  // ready-to-show never fires (e.g., renderer error before first paint).
  if (!app.isPackaged) {
    mainWindow.webContents.on('did-finish-load', () => {
      console.log('[main] did-finish-load — forcing window show + DevTools')
      mainWindow.show()
      mainWindow.webContents.openDevTools({ mode: 'detach' })
    })
    mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
      console.error(`[main] did-fail-load code=${code} desc=${desc} url=${url}`)
      mainWindow.show()
    })
    mainWindow.webContents.on('render-process-gone', (_e, details) => {
      console.error(`[main] render-process-gone reason=${details.reason} exitCode=${details.exitCode}`)
    })
  }

  mainWindow.webContents.setWindowOpenHandler((details) => {
    try {
      // Only allow https: links to open externally; drop everything else.
      if (new URL(details.url).protocol === 'https:') {
        shell.openExternal(details.url)
      }
    } catch {
      // Malformed URL — ignore
    }
    return { action: 'deny' }
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}

// Dev only: run against a throwaway profile, e.g. to see the first-run experience without touching real settings.
if (!app.isPackaged && process.env['TOOLS_HUB_USER_DATA']) {
  app.setPath('userData', process.env['TOOLS_HUB_USER_DATA'])
}

// An AI app (ChatGPT/Codex, Claude, Cursor) launches this exe with mcp-server.js to serve MCP over
// stdio, which only works under ELECTRON_RUN_AS_NODE=1 (a GUI-subsystem Electron process can't read
// piped stdin on Windows). If a client drops that env var we'd otherwise boot the whole app and pop
// a window every time the client starts, so exit quietly instead.
const mcpScript = process.argv.find((a) => /[\\/]mcp-server\.js$/i.test(a))

if (mcpScript) {
  console.error('[tools-hub] MCP server launched without ELECTRON_RUN_AS_NODE=1; exiting. Reconnect the AI app from Settings.')
  app.exit(1)} else if (!app.requestSingleInstanceLock()) {
  // Another Tools Hub is already running; it will focus itself.
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })

  app.whenReady().then(() => {
    app.setAppUserModelId(HubConfig.appId)

    migrateLegacyUserData()
    registerIpcHandlers()
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow()
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
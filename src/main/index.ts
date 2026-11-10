import { app, BrowserWindow, shell } from 'electron'
import { join } from 'path'
import { registerIpcHandlers } from './ipc-handlers'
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

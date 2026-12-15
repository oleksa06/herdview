import { app, BrowserWindow, ipcMain, screen, shell } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerSettings } from './settings'
import { HcClient } from './hc'
import { registerHc } from './ipc'
import { closeAllPty, registerPty } from './pty'
import { registerTabs, Tabs } from './tabs'
import { registerFiles } from './files'

// An error in the main process must not stop the app behind a modal dialog: log it and go on.
process.on('uncaughtException', (err) => console.error('[wb] uncaught', err))
process.on('unhandledRejection', (err) => console.error('[wb] unhandled rejection', err))

// niri / Wayland: native Wayland backend, crisp text, correct fractional scale.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto')
app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations,WaylandFractionalScaleV1')

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 900,
    minHeight: 560,
    backgroundColor: '#0E0F11',
    title: 'workbench',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win.show())
  // Dev aid: WB_SNAPSHOT=/path.png saves a frame of the window once it has rendered,
  // and again on every SIGUSR2 (works even while the screen is locked).
  if (process.env.WB_SNAPSHOT) {
    const snap = async () => {
      const img = await win.capturePage()
      writeFileSync(process.env.WB_SNAPSHOT!, img.toPNG())
      console.log('[wb] snapshot', img.getSize(), 'scale', screen.getPrimaryDisplay().scaleFactor)
    }
    win.webContents.once('did-finish-load', () => setTimeout(snap, 1500))
    process.on('SIGUSR2', snap)
  }
  // The app UI never opens windows itself; external links go to the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
  return win
}

app.whenReady().then(() => {
  registerSettings()
  const hc = new HcClient()
  registerHc(hc)
  registerPty()
  registerFiles()
  hc.start()
  const win = createWindow()
  const tabs = new Tabs(win)
  registerTabs(tabs)
  tabs.restore()
  // A link clicked in a terminal opens here, in the shared browser.
  ipcMain.handle('browser:open', (_e, url: string) => {
    tabs.create(url)
    win.webContents.send('tabs:command', 'show')
  })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => closeAllPty())

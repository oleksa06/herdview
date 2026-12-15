import { app, BrowserWindow, screen, shell } from 'electron'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerSettings } from './settings'

// niri / Wayland: native Wayland backend, crisp text, correct fractional scale.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto')
app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations,WaylandFractionalScaleV1')

function createWindow(): void {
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
  // Dev aid: WB_SNAPSHOT=/path.png saves a frame of the window once it has rendered.
  if (process.env.WB_SNAPSHOT) {
    win.webContents.once('did-finish-load', () =>
      setTimeout(async () => {
        const img = await win.webContents.capturePage()
        writeFileSync(process.env.WB_SNAPSHOT!, img.toPNG())
        console.log('[wb] snapshot', img.getSize(), 'scale', screen.getPrimaryDisplay().scaleFactor)
      }, 1500)
    )
  }
  // The app UI never opens windows itself; external links go to the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
}

app.whenReady().then(() => {
  registerSettings()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
app.on('window-all-closed', () => app.quit())

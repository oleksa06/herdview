import { app, BrowserWindow, ipcMain, screen, session, shell } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getSetting, registerSettings, setSetting } from './settings'
import { HcClient } from './hc'
import { registerHc } from './ipc'
import { closeAllPty, registerPty } from './pty'
import { registerTabs, Tabs } from './tabs'
import { registerFiles } from './files'
import { CdpProxy } from './cdp-proxy'
import { serveActiveTab } from './active-tab'
import { startLimits } from './limits'
import { registerPiStats } from './pi-stats'
import { onPrefs, registerPrefs } from './prefs'
import { applyAdblock } from './adblock'
import { agentName } from './agents'

/** The agent's own colour for its cursor (as in the sidebar). */
const AGENT_COLORS: Record<string, string> = { 'Claude Code': '#E58A62', pi: '#5CC8BE', Codex: '#E8E8E8', OpenCode: '#B9A6FF', Gemini: '#8EA6F2' }

// An error in the main process must not stop the app behind a modal dialog: log it and go on.
process.on('uncaughtException', (err) => console.error('[wb] uncaught', err))
process.on('unhandledRejection', (err) => console.error('[wb] unhandled rejection', err))

// Agents drive the shared browser over CDP on 127.0.0.1:9222, through a proxy that shows
// them only the browser tabs. Electron's own debugging port is random and loopback-only.
const CDP_PORT = Number(process.env.WB_CDP_PORT || 9222)
// One Herdview at a time (two would fight over the CDP and API ports): a second start
// brings the first window forward. Asked first, so a second start opens no debugging port
// of its own and doesn't overwrite DevToolsActivePort, the first one's port.
const firstInstance = app.requestSingleInstanceLock()
if (firstInstance) {
  app.commandLine.appendSwitch('remote-debugging-port', '0')
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
}
// Background and covered tabs must keep rendering (an agent may be clicking in them).
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')

/**
 * Electron's real debugging port, from the DevToolsActivePort file it writes at start: read
 * once and kept, so nothing that writes the file later can point the proxy elsewhere.
 */
let ourPort: number | null = null
function devtoolsPort(): number | null {
  if (ourPort) return ourPort
  try { ourPort = Number(readFileSync(join(app.getPath('userData'), 'DevToolsActivePort'), 'utf8').split('\n')[0]) || null } catch { /* not yet */ }
  return ourPort
}

// niri / Wayland: native Wayland backend, crisp text, correct fractional scale.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto')
app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations,WaylandFractionalScaleV1')

function createWindow(): BrowserWindow {
  // The window's size survives restarts (Wayland leaves its place to the compositor).
  const saved = (getSetting('window') as { width: number; height: number; maximized?: boolean } | null) ?? { width: 1600, height: 960 }
  const win = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    icon: join(__dirname, '../../assets/icons/herdview-terminal-512.png'),
    minWidth: 900,
    minHeight: 560,
    backgroundColor: '#0a0a0a',
    title: 'Herdview',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  // No menu bar, not even on Alt (Alt is ours: Herdr's keys use it).
  win.removeMenu()
  win.once('ready-to-show', () => { if (saved.maximized) win.maximize(); win.show() })
  let sizeTimer: NodeJS.Timeout | null = null
  const saveSize = () => {
    if (sizeTimer) clearTimeout(sizeTimer)
    sizeTimer = setTimeout(() => {
      if (win.isDestroyed()) return
      const maximized = win.isMaximized()
      const [width, height] = maximized ? [saved.width, saved.height] : win.getSize()
      setSetting('window', { width, height, maximized })
    }, 500)
  }
  win.on('resize', saveSize)
  win.on('maximize', saveSize)
  win.on('unmaximize', saveSize)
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

if (!firstInstance) app.quit()
app.on('second-instance', () => {
  const w = BrowserWindow.getAllWindows()[0]
  if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus() }
})

app.whenReady().then(() => {
  registerSettings()
  registerPrefs()
  const hc = new HcClient()
  registerHc(hc)
  registerPty()
  registerFiles()
  startLimits()
  registerPiStats()
  hc.start()
  const win = createWindow()
  const tabs = new Tabs(win)
  registerTabs(tabs)
  tabs.restore()
  // Ads and trackers: on at start (as Settings say) and whenever Settings change.
  const browserSession = session.fromPartition('persist:browser')
  applyAdblock(browserSession)
  onPrefs(() => applyAdblock(browserSession))
  // A page that needs a person (a CAPTCHA, Cloudflare's check): the window shows it and calls the user.
  tabs.onNeedsHuman = (id, service, terminal) => {
    if (!win.isDestroyed()) win.webContents.send('tabs:needs-human', { id, service, terminal })
  }
  devtoolsPort() // our own port, remembered right away
  const cdp = new CdpProxy(devtoolsPort, tabs)
  cdp.onActivity = (targetId, terminal) => tabs.noteAgent(targetId, terminal)
  tabs.agentWorking = (terminal) => {
    const t = terminal ? hc.terminal(terminal) : undefined
    return t?.status?.state ? t.status.state === 'working' : null
  }
  tabs.agentLook = (terminal) => {
    const t = terminal ? hc.terminal(terminal) : undefined
    const label = t ? agentName(t) : 'Agent'
    return { label, color: AGENT_COLORS[label] ?? '#8EA6F2' }
  }
  const uiUrl = process.env.ELECTRON_RENDERER_URL || 'file://' + join(__dirname, '../renderer/')
  win.webContents.once('did-finish-load', () => cdp.hide(win.webContents, uiUrl))
  cdp.listen(CDP_PORT)
    .then(() => console.log(`[wb] CDP for agents on 127.0.0.1:${CDP_PORT}`))
    .catch((e) => console.error(`[wb] CDP port ${CDP_PORT} unavailable:`, e.message))
  const API_PORT = Number(process.env.WB_API_PORT || 9223)
  serveActiveTab(tabs, API_PORT)
    .then(() => console.log(`[wb] active-tab API on 127.0.0.1:${API_PORT}`))
    .catch((e) => console.error(`[wb] API port ${API_PORT} unavailable:`, e.message))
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

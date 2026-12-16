import {
  app, BrowserWindow, clipboard, ipcMain, Menu, session, WebContentsView,
  type Rectangle, type Session, type WebContents
} from 'electron'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, basename, join } from 'node:path'
import { getSetting, setSetting } from './settings'
import { prefs } from './prefs'
import { targetIdOf, type TabsApi } from './cdp-proxy'
import { GLOBAL_KEYS, keyName } from '../shared/keys'
import { CURSOR_WORLD, cursorScript } from './cursor'
import { HUMAN_CHECK_SCRIPT } from './human-check'

/** The world the page checks run in (apart from the page's own scripts). */
const HUMAN_WORLD = 1043

/** What the window's tab strip needs to know about one tab. */
export interface TabInfo {
  id: number
  url: string
  title: string
  favicon: string | null
  loading: boolean
  canBack: boolean
  canForward: boolean
  /** The agent that last acted in this tab over CDP: its hc terminal (null: unknown) and when. */
  agent: { terminal: string | null; at: number } | null
  /** A check only a person can pass is on this page (its service), see human-check.ts. */
  human: string | null
}

export interface DownloadInfo { id: string; name: string; path: string; received: number; total: number; state: string }

const HOME_URL = 'about:blank'
const SEARCH: Record<string, string> = {
  google: 'https://www.google.com/search?q=',
  duckduckgo: 'https://duckduckgo.com/?q=',
  bing: 'https://www.bing.com/search?q=',
  kagi: 'https://kagi.com/search?q=',
  startpage: 'https://www.startpage.com/do/search?q='
}

/** Text typed in the address bar → a URL: an address as is, anything else is a search. */
export function toUrl(text: string): string {
  const t = text.trim()
  if (!t) return HOME_URL
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^localhost:\d/i.test(t)) return t
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(t)) return 'http://' + t
  if (!/\s/.test(t) && /^[^/]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(t)) return 'https://' + t
  return (SEARCH[prefs().searchEngine] ?? SEARCH.google) + encodeURIComponent(t)
}

/**
 * The browser panel: one WebContentsView per tab in a persistent profile of its own,
 * laid over the panel's page area at the bounds the window reports.
 */
export class Tabs implements TabsApi {
  private win: BrowserWindow
  private ses: Session
  private views = new Map<number, WebContentsView>()
  private order: number[] = []
  private active: number | null = null
  private bounds: Rectangle | null = null // null: the panel is hidden
  private shown: WebContentsView | null = null
  private downloads = new Map<string, DownloadInfo>()
  private emitTimer: NodeJS.Timeout | null = null

  constructor(win: BrowserWindow) {
    this.win = win
    this.ses = session.fromPartition('persist:browser')
    // Sites treat "Electron" in the user agent as an unknown browser; look like the Chrome it is.
    this.ses.setUserAgent(this.ses.getUserAgent().replace(/\s(Electron|herdview|workbench)\/\S+/g, ''))
    this.ses.on('will-download', (_e, item) => {
      const id = String(Date.now()) + Math.random().toString(16).slice(2, 6)
      const path = uniquePath(join(app.getPath('downloads') || join(homedir(), 'Downloads'), item.getFilename()))
      item.setSavePath(path)
      const info: DownloadInfo = { id, name: basename(path), path, received: 0, total: item.getTotalBytes(), state: 'progressing' }
      this.downloads.set(id, info)
      const upd = () => { info.received = item.getReceivedBytes(); info.total = item.getTotalBytes(); this.changed() }
      item.on('updated', (_ev, state) => { info.state = state; upd() })
      item.once('done', (_ev, state) => { info.state = state; upd() })
      upd()
    })
  }

  /** Reopen the tabs of the last run, or one empty tab. */
  restore(): void {
    const saved = (getSetting('browser.tabs') as { urls: string[]; active: number } | null) ?? null
    const urls = saved?.urls?.length ? saved.urls : [HOME_URL]
    const ids = urls.map((u) => this.create(u, false))
    this.select(ids[Math.min(saved?.active ?? 0, ids.length - 1)])
  }

  private wire(view: WebContentsView, id: number): void {
    const wc = view.webContents
    const upd = () => this.changed()
    wc.on('did-start-loading', upd)
    wc.on('did-stop-loading', upd)
    wc.on('did-navigate', upd)
    wc.on('did-navigate-in-page', upd)
    // A page that can't load shows why, instead of silently staying on the last one.
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.url.startsWith('data:')) (view as any).failed = null })
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return // -3: aborted by a newer navigation
      ;(view as any).failed = url
      wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(errorPage(url, desc, code))).catch(() => {})
    })
    wc.on('page-title-updated', () => { upd(); this.checkSoon(id) })
    wc.on('did-stop-loading', () => this.checkSoon(id))
    wc.on('did-navigate-in-page', () => this.checkSoon(id))
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) this.dismissed.delete(id) })
    wc.on('page-favicon-updated', (_e, icons) => { (view as any).favicon = icons[0] ?? null; upd() })
    // window.close() from a page (an OAuth popup when it's done) destroys it: drop its tab.
    // Never touch views from inside the destruction itself: do it on the next turn.
    wc.on('destroyed', () => setImmediate(() => this.close(id)))
    // Every new window becomes a tab. Allowing it (rather than opening the URL ourselves)
    // keeps window.opener, which OAuth popups need to hand the result back.
    wc.setWindowOpenHandler((details) => {
      if (details.disposition === 'background-tab') {
        this.create(details.url, false)
        return { action: 'deny' }
      }
      return {
        action: 'allow',
        outlivesOpener: true,
        createWindow: (options) => {
          const child = new WebContentsView({ webPreferences: options.webPreferences, webContents: (options as any).webContents })
          const childId = this.adopt(child, id)
          this.select(childId)
          return child.webContents
        }
      }
    })
    wc.on('before-input-event', (e, input) => this.shortcut(e, input, id))
    // A new page has no cursor of its own: put the agent's back where it was.
    wc.on('dom-ready', () => { if (this.cursors.get(id)?.shown) this.drawCursor(id, 'show') })
    wc.on('context-menu', (_e, p) => this.contextMenu(wc, p))
  }

  private adopt(view: WebContentsView, after?: number): number {
    const id = view.webContents.id
    view.setBackgroundColor('#FFFFFF')
    view.setBorderRadius(this.radius)
    // Tabs under the shown one keep running at full speed: agents work in them.
    view.webContents.setBackgroundThrottling(false)
    this.views.set(id, view)
    const at = after != null ? this.order.indexOf(after) : -1
    if (at >= 0) this.order.splice(at + 1, 0, id)
    else this.order.push(id)
    this.wire(view, id)
    this.layout()
    this.changed()
    return id
  }

  create(url: string, focus = true): number {
    const view = new WebContentsView({
      webPreferences: { session: this.ses, sandbox: true, contextIsolation: true, nodeIntegration: false }
    })
    const id = this.adopt(view, focus && this.active != null ? this.active : undefined)
    view.webContents.loadURL(toUrl(url)).catch(() => {})
    if (focus) this.select(id)
    return id
  }

  select(id: number): void {
    if (!this.views.has(id)) return
    this.active = id
    this.layout()
    this.changed()
  }

  close(id: number): void {
    const view = this.views.get(id)
    if (!view) return
    const i = this.order.indexOf(id)
    this.forget(id)
    // A page that closed itself has no webContents left on its view.
    const wc = live(view)
    if (wc) setImmediate(() => { if (!wc.isDestroyed()) wc.close() })
    if (!this.order.length) this.create(HOME_URL)
    else if (this.active === id || this.active == null) this.select(this.order[Math.min(i, this.order.length - 1)])
  }

  private forget(id: number): void {
    const view = this.views.get(id)
    if (!view) return
    if (this.attached.has(view)) { if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view); this.attached.delete(view) }
    if (this.shown === view) this.shown = null
    this.views.delete(id)
    this.order = this.order.filter((x) => x !== id)
    if (this.active === id) this.active = null
    this.changed()
  }

  /** Show the active tab at the panel's page area, or nothing while the panel is hidden. */
  private radius = 0
  setBounds(b: (Rectangle & { radius?: number }) | null): void {
    this.bounds = b && b.width > 0 && b.height > 0 ? b : null
    if (b?.radius != null && Math.round(b.radius) !== this.radius) {
      this.radius = Math.round(b.radius)
      for (const v of this.views.values()) v.setBorderRadius(this.radius)
    }
    this.layout()
  }

  /**
   * Every tab stays in the window and keeps rendering, so an agent can work in a tab the
   * user isn't looking at (clicks wait for frames). The active tab lies on top at the
   * panel; the others lie under it; with the panel hidden all of them sit just outside
   * the window, still live.
   */
  private lastSize = { width: 800, height: 900 }
  private attached = new Set<WebContentsView>()
  private layout(): void {
    if (this.win.isDestroyed()) return
    if (this.bounds) this.lastSize = { width: this.bounds.width, height: this.bounds.height }
    const [ww] = this.win.getContentSize()
    const rect = this.bounds ? roundRect(this.bounds) : { x: ww + 50, y: 0, ...this.lastSize }
    const top = this.active != null ? this.views.get(this.active) ?? null : null
    for (const id of this.order) {
      const v = this.views.get(id)!
      if (v === top) continue
      if (!this.attached.has(v)) { this.win.contentView.addChildView(v); this.attached.add(v) }
      v.setBounds(rect)
    }
    if (top) {
      this.win.contentView.addChildView(top) // re-adding puts it on top
      this.attached.add(top)
      top.setBounds(rect)
    }
    this.shown = this.bounds ? top : null
  }

  navigate(id: number, action: 'back' | 'forward' | 'reload' | 'stop' | string): void {
    const wc = live(this.views.get(id))
    if (!wc) return
    const h = wc.navigationHistory
    if (action === 'back') h.canGoBack() && h.goBack()
    else if (action === 'forward') h.canGoForward() && h.goForward()
    else if (action === 'reload') wc.reload()
    else if (action === 'stop') wc.stop()
    else wc.loadURL(toUrl(action)).catch(() => {})
  }

  private targetIds = new WeakMap<WebContents, string>()
  private agentOf = new Map<number, { terminal: string | null; at: number }>()
  private lastSent = new Map<number, number>()

  /** An agent sent a command to this target: mark its tab (sent to the window at most 1/s per tab). */
  noteAgent(targetId: string, terminal: string | null): void {
    this.tabOfTarget(targetId).then((id) => {
      if (id == null) return
      const now = Date.now()
      const prev = this.agentOf.get(id)
      this.agentOf.set(id, { terminal, at: now })
      this.cursorBusy(id, terminal, null)
      if (!prev || prev.terminal !== terminal || now - (this.lastSent.get(id) ?? 0) > 1000) {
        this.lastSent.set(id, now)
        this.changed()
      }
    })
  }

  /** A tab's CDP target id (cached). */
  async targetOf(id: number): Promise<string | null> {
    const wc = live(this.views.get(id))
    if (!wc) return null
    let t = this.targetIds.get(wc)
    if (!t) { t = await targetIdOf(wc); this.targetIds.set(wc, t) }
    return t
  }

  async tabOfTarget(targetId: string): Promise<number | null> {
    for (const id of this.order) if ((await this.targetOf(id).catch(() => null)) === targetId) return id
    return null
  }

  async createForAgent(url: string, background: boolean): Promise<string> {
    const id = this.create(url, !background)
    const t = await this.targetOf(id)
    if (!t) throw new Error('tab closed')
    return t
  }

  activateTarget(targetId: string): void {
    this.tabOfTarget(targetId).then((id) => { if (id != null && id !== this.active) this.select(id) })
  }

  // ---- a page that needs a person: spotted here, shown by the panel, the user is called ----
  private human = new Map<number, string>()
  /** Tabs where the user closed the notice: not again until the tab goes to another page. */
  private dismissed = new Set<number>()
  private checkTimers = new Map<number, NodeJS.Timeout[]>()
  /** Called when a tab starts needing a person: the window shows it and calls the user. */
  onNeedsHuman: ((id: number, service: string, terminal: string | null) => void) | null = null

  /** Look a few times after a page changes (checks often draw themselves a moment later). */
  private checkSoon(id: number): void {
    for (const t of this.checkTimers.get(id) ?? []) clearTimeout(t)
    this.checkTimers.set(id, [400, 1500, 4000].map((ms) => setTimeout(() => this.checkHuman(id), ms)))
  }

  private async checkHuman(id: number): Promise<void> {
    const wc = live(this.views.get(id))
    if (!wc) { this.human.delete(id); return }
    const found: string | null = await wc.executeJavaScriptInIsolatedWorld(HUMAN_WORLD, [{ code: HUMAN_CHECK_SCRIPT }]).catch(() => null)
    const was = this.human.get(id) ?? null
    const now = found && !this.dismissed.has(id) ? found : null
    if (now) {
      this.human.set(id, now)
      // Still there: look again until it's passed.
      this.checkTimers.set(id, [setTimeout(() => this.checkHuman(id), 2000)])
    } else this.human.delete(id)
    if (now === was) return
    this.changed()
    if (now && !was) {
      const a = this.agentOf.get(id)
      const terminal = a && Date.now() - a.at < 120_000 ? a.terminal : null
      // An agent ran into it: show that tab (the user may be looking elsewhere).
      if (a && Date.now() - a.at < 120_000) this.select(id)
      this.onNeedsHuman?.(id, now, terminal)
    }
  }

  /** The user closed the notice on this tab. */
  dismissHuman(id: number): void {
    this.dismissed.add(id)
    if (this.human.delete(id)) this.changed()
  }

  /** Who an hc terminal is, for its cursor: set by the app (name and colour). */
  agentLook: (terminal: string | null) => { label: string; color: string } = () => ({ label: 'Agent', color: '#8EA6F2' })

  /** Is this hc terminal's agent working right now (set by the app; false: unknown). */
  agentWorking: (terminal: string | null) => boolean | null = () => null

  /**
   * The agent's cursor in each tab: where it last pointed, whose it is, when the agent last
   * did anything there. It shows as soon as an agent acts in a tab — not only when it moves
   * the mouse — stays while the agent works (3 min at most without a command), fades a few
   * seconds after it stops, and comes back on each new page the tab loads meanwhile.
   */
  private cursors = new Map<number, { x: number | null; y: number | null; terminal: string | null; at: number; shown: boolean; quietUntil: number }>()
  private cursorTimer: NodeJS.Timeout | null = null

  private drawCursor(id: number, type: string): Promise<unknown> {
    const wc = live(this.views.get(id))
    const c = this.cursors.get(id)
    if (!wc || !c) return Promise.resolve()
    const code = type === 'hide' || type === 'fade'
      ? cursorScript({ type })
      : cursorScript({ type, x: c.x, y: c.y, ...this.agentLook(c.terminal) })
    return wc.executeJavaScriptInIsolatedWorld(CURSOR_WORLD, [{ code }]).catch(() => {})
  }

  private cursorBusy(id: number, terminal: string | null, event: { type: string; x: number; y: number } | null): void {
    if (!prefs().agentCursor) return
    const now = Date.now()
    let c = this.cursors.get(id)
    if (!c) { c = { x: null, y: null, terminal, at: now, shown: false, quietUntil: 0 }; this.cursors.set(id, c) }
    c.terminal = terminal
    c.at = now
    if (event) { c.x = event.x; c.y = event.y }
    if (now < c.quietUntil) return
    if (event) { c.shown = true; this.drawCursor(id, event.type) }
    else if (!c.shown) { c.shown = true; this.drawCursor(id, 'show') }
    if (!this.cursorTimer) this.cursorTimer = setInterval(() => this.cursorTick(), 1000)
  }

  /** Once a second: fade cursors whose agents stopped, bring back ones a screenshot hid. */
  private cursorTick(): void {
    const now = Date.now()
    for (const [id, c] of this.cursors) {
      if (!live(this.views.get(id))) { this.cursors.delete(id); continue }
      const idle = now - c.at
      const working = this.agentWorking(c.terminal)
      const keep = prefs().agentCursor && (working === true ? idle < 180_000 : idle < 6_000)
      if (!keep) {
        if (c.shown) this.drawCursor(id, 'fade')
        this.cursors.delete(id)
      } else if (!c.shown && now >= c.quietUntil) {
        c.shown = true
        this.drawCursor(id, 'show')
      }
    }
    if (!this.cursors.size && this.cursorTimer) { clearInterval(this.cursorTimer); this.cursorTimer = null }
  }

  pointer(targetId: string, event: { type: string; x: number; y: number }, terminal: string | null): void {
    this.tabOfTarget(targetId).then((id) => { if (id != null) this.cursorBusy(id, terminal, event) })
  }

  async beforeCapture(targetId: string): Promise<void> {
    const id = await this.tabOfTarget(targetId)
    const c = id != null ? this.cursors.get(id) : undefined
    if (id == null || !c) return
    // Out of the picture, and out of sight for a moment so the screenshot can't catch it coming back.
    c.quietUntil = Date.now() + 1500
    c.shown = false
    await Promise.race([this.drawCursor(id, 'hide'), new Promise((r) => setTimeout(r, 300))])
  }

  /** A picture of the shown tab, to stand in for it while something covers the panel. */
  async snapshot(): Promise<string | null> {
    const wc = this.active != null ? live(this.views.get(this.active)) : null
    if (!wc || !this.bounds) return null
    try { return (await wc.capturePage()).toDataURL() } catch { return null }
  }

  focusPage(): void {
    if (this.active != null) live(this.views.get(this.active))?.focus()
  }

  activeId(): number | null { return this.active }
  panelVisible(): boolean { return this.bounds != null }
  webContentsOf(id: number): WebContents | undefined { return live(this.views.get(id)) ?? undefined }

  list(): TabInfo[] {
    return this.order.filter((id) => live(this.views.get(id))).map((id) => {
      const view = this.views.get(id)!
      const wc = view.webContents
      const failed: string | null = (view as any).failed ?? null
      return {
        id,
        url: failed && wc.getURL().startsWith('data:') ? failed : wc.getURL(),
        title: wc.getTitle() || wc.getURL(),
        favicon: (view as any).favicon ?? null,
        loading: wc.isLoading(),
        canBack: wc.navigationHistory.canGoBack(),
        canForward: wc.navigationHistory.canGoForward(),
        agent: this.agentOf.get(id) ?? null,
        human: this.human.get(id) ?? null
      }
    })
  }

  state() {
    return { tabs: this.list(), active: this.active, downloads: [...this.downloads.values()].slice(-5) }
  }

  private changed(): void {
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      if (this.win.isDestroyed()) return
      this.win.webContents.send('tabs:state', this.state())
      const urls = this.list().map((t) => t.url).filter((u) => u && !u.startsWith('devtools:'))
      setSetting('browser.tabs', { urls, active: Math.max(0, this.order.indexOf(this.active ?? -1)) })
    }, 50)
  }

  /** Browser keys work while a page has the keyboard too. */
  /**
   * Keys pressed inside a page: the browser's own (by physical key, so any layout works),
   * then the app's global keys, which go to the window as commands.
   */
  private shortcut(e: Electron.Event, input: Electron.Input, id: number): void {
    if (input.type !== 'keyDown') return
    const name = keyName(input)
    const send = (cmd: string) => { e.preventDefault(); this.win.webContents.send('tabs:command', cmd) }
    switch (name) {
      case 'ctrl-t': e.preventDefault(); this.create(HOME_URL); send('focus-address'); return
      case 'ctrl-w': e.preventDefault(); this.close(id); return
      case 'ctrl-l': send('focus-address'); return
      case 'ctrl-r': case 'f5': e.preventDefault(); this.navigate(id, 'reload'); return
      case 'alt-left': e.preventDefault(); this.navigate(id, 'back'); return
      case 'alt-right': e.preventDefault(); this.navigate(id, 'forward'); return
      case 'f12': e.preventDefault(); live(this.views.get(id))?.toggleDevTools(); return
    }
    const cmd = GLOBAL_KEYS[name]
    if (cmd) send('cmd:' + cmd)
  }

  private contextMenu(wc: WebContents, p: Electron.ContextMenuParams): void {
    const items: Electron.MenuItemConstructorOptions[] = []
    if (p.linkURL) {
      items.push(
        { label: 'Open link in new tab', click: () => this.create(p.linkURL, false) },
        { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) },
        { type: 'separator' }
      )
    }
    if (p.isEditable) items.push({ role: 'cut', label: 'Cut' }, { role: 'copy', label: 'Copy' }, { role: 'paste', label: 'Paste' }, { type: 'separator' })
    else if (p.selectionText) items.push({ role: 'copy', label: 'Copy' }, { type: 'separator' })
    items.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) }
    )
    Menu.buildFromTemplate(items).popup({ window: this.win })
  }
}

function errorPage(url: string, desc: string, code: number): string {
  const esc = (x: string) => x.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  return `<!doctype html><title>Can't open</title><body style="font:14px system-ui;background:#16171A;color:#B4B2AC;padding:48px">
<h2 style="color:#ECEAE4;font-weight:600">This page didn't open</h2><p style="font-family:monospace">${esc(url)}</p>
<p>${esc(desc)} (${code})</p></body>`
}

/** The view's page, unless it is gone (closed by itself or crashed away). */
function live(view: WebContentsView | undefined | null): WebContents | null {
  const wc = view?.webContents
  return wc && !wc.isDestroyed() ? wc : null
}

function roundRect(r: Rectangle): Rectangle {
  return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
}

/** ~/Downloads/name.ext, or name (1).ext if that exists. */
function uniquePath(p: string): string {
  if (!existsSync(p)) return p
  const ext = extname(p), stem = p.slice(0, p.length - ext.length)
  for (let i = 1; ; i++) if (!existsSync(`${stem} (${i})${ext}`)) return `${stem} (${i})${ext}`
}

export function registerTabs(tabs: Tabs): void {
  ipcMain.handle('tabs:state', () => tabs.state())
  ipcMain.handle('tabs:create', (_e, url: string) => tabs.create(url ?? HOME_URL))
  ipcMain.handle('tabs:select', (_e, id: number) => tabs.select(id))
  ipcMain.handle('tabs:close', (_e, id: number) => tabs.close(id))
  ipcMain.handle('tabs:dismiss-human', (_e, id: number) => tabs.dismissHuman(id))
  ipcMain.handle('tabs:navigate', (_e, id: number, action: string) => tabs.navigate(id, action))
  ipcMain.on('tabs:bounds', (_e, b: Rectangle | null) => tabs.setBounds(b))
  ipcMain.handle('tabs:focus-page', () => tabs.focusPage())
  ipcMain.handle('tabs:snapshot', () => tabs.snapshot())
}

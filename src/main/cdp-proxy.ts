import http from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import type { WebContents } from 'electron'
import { terminalOfPeer } from './peer'

/**
 * CDP for agents on 127.0.0.1:9222, in front of Electron's own debugging port (random,
 * loopback). Agents get real CDP — Playwright MCP, agent-browser — but see only the
 * browser panel's tabs: the app's own page and DevTools are hidden, a new page becomes
 * a panel tab, and nothing they do can reach the interface.
 */

export interface TabsApi {
  /** Open a tab for an agent; resolves to its CDP target id. */
  createForAgent(url: string, background: boolean): Promise<string>
  /** Show the tab with this target id in the panel. */
  activateTarget(targetId: string): void
  /** An agent moved, clicked or scrolled the mouse in a tab (CSS pixels of its viewport). */
  pointer(targetId: string, event: { type: string; x: number; y: number }, terminal: string | null): void
  /** About to take a picture of a tab for an agent: take the agent's cursor out of it first. */
  beforeCapture(targetId: string): Promise<void>
}

/**
 * Passes a client's messages on in order, but lets one wait for something first (a cursor
 * to hide before a screenshot): the ones after it wait too, so the order never changes.
 */
class InOrder {
  private queue: Promise<unknown> = Promise.resolve()
  private waiting = 0
  run(job: () => unknown, mustWait: boolean): void {
    if (!mustWait && !this.waiting) { job(); return }
    this.waiting++
    this.queue = this.queue.then(job).catch(() => {}).finally(() => { this.waiting-- })
  }
}

type Json = Record<string, any>

/**
 * Commands a client sends on its own to set a page up — Playwright does this to every new
 * tab it sees, even while the agent behind it does nothing. They are not the agent acting.
 */
function isSetup(method: string | undefined): boolean {
  if (!method) return true
  return /\.(enable|disable)$/.test(method)
    || method.startsWith('Target.') || method.startsWith('Emulation.') || method.startsWith('Log.')
    || method.startsWith('Security.') || method.startsWith('ServiceWorker.') || method.startsWith('Inspector.')
    || ['Runtime.runIfWaitingForDebugger', 'Runtime.addBinding', 'Page.addScriptToEvaluateOnNewDocument',
      'Page.setLifecycleEventsEnabled', 'Page.getFrameTree', 'Page.createIsolatedWorld', 'Page.setInterceptFileChooserDialog',
      'Page.setBypassCSP', 'Network.setExtraHTTPHeaders', 'Network.setCacheDisabled', 'Fetch.continueRequest'].includes(method)
}
interface Who { terminal: string | null; ready: Promise<void> }

export class CdpProxy {
  private hiddenIds = new Set<string>()
  private hiddenUrlPrefixes: string[] = ['devtools://']
  /** Who last sent a command to each tab, and when (target id → hc terminal or null, ms). */
  readonly activity = new Map<string, { terminal: string | null; at: number }>()
  onActivity: ((targetId: string, terminal: string | null) => void) | null = null

  constructor(private upstreamPort: () => number | null, private tabs: TabsApi) {}

  /** The app's interface: never shown to agents (by target id and by URL). */
  async hide(wc: WebContents, url: string): Promise<void> {
    this.hiddenUrlPrefixes.push(url)
    const id = await targetIdOf(wc).catch(() => null)
    if (id) this.hiddenIds.add(id)
  }

  private hidden(info: { targetId?: string; url?: string; type?: string } | undefined): boolean {
    if (!info) return false
    if (info.targetId && this.hiddenIds.has(info.targetId)) return true
    if (info.type === 'browser') return false
    const url = info.url ?? ''
    return this.hiddenUrlPrefixes.some((p) => p && url.startsWith(p))
  }

  private touch(targetId: string | undefined, who: Who): void {
    if (!targetId) return
    const at = Date.now()
    // Report once we know which terminal the client runs in (looked up on connect).
    who.ready.then(() => {
      this.activity.set(targetId, { terminal: who.terminal, at })
      this.onActivity?.(targetId, who.terminal)
    })
  }

  listen(port: number): Promise<void> {
    const server = http.createServer((req, res) => this.http(req, res, port).catch((e) => {
      res.writeHead(502); res.end(String(e))
    }))
    const wss = new WebSocketServer({ noServer: true })
    server.on('upgrade', (req, socket, head) => {
      const up = this.upstreamPort()
      const m = /^\/devtools\/(browser|page)\/([^/?]+)/.exec(req.url ?? '')
      if (!up || !m) { socket.destroy(); return }
      const [, kind, id] = m
      if (kind === 'page' && this.hiddenIds.has(id)) { socket.destroy(); return }
      // Which agent this is: the hc terminal its process runs in (looked up once per connection).
      const who: Who = { terminal: null, ready: Promise.resolve() }
      if (req.socket.remotePort) {
        who.ready = terminalOfPeer(req.socket.remotePort).then((t) => { who.terminal = t }, () => {})
      }
      wss.handleUpgrade(req, socket, head, (client) => {
        const upstream = new WebSocket(`ws://127.0.0.1:${up}${req.url}`, { perMessageDeflate: false, maxPayload: 512 * 1024 * 1024 })
        if (kind === 'browser') this.browserSession(client, upstream, who)
        else this.pageSession(client, upstream, id, who)
      })
    })
    return new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => resolve())
    })
  }

  // ---- HTTP: /json/version, /json/list, /json/new, /json/activate, /json/close ----
  private async http(req: http.IncomingMessage, res: http.ServerResponse, port: number): Promise<void> {
    const up = this.upstreamPort()
    if (!up) { res.writeHead(503); res.end('browser not ready'); return }
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname.replace(/\/$/, '')
    const fix = (s: string) => s.replaceAll(`127.0.0.1:${up}`, `127.0.0.1:${port}`).replaceAll(`localhost:${up}`, `127.0.0.1:${port}`)
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=UTF-8' })
      res.end(typeof body === 'string' ? body : JSON.stringify(body, null, 2))
    }
    const upstream = async (p: string) => (await fetch(`http://127.0.0.1:${up}${p}`)).json() as Promise<any>

    if (path === '/json/version') { send(200, fix(JSON.stringify(await upstream('/json/version')))); return }
    if (path === '/json' || path === '/json/list') {
      const list = (await upstream('/json/list')) as Json[]
      const shown = list.filter((t) => !this.hidden({ targetId: t.id, url: t.url, type: t.type }))
        .map((t) => ({ ...t, devtoolsFrontendUrl: undefined }))
      send(200, fix(JSON.stringify(shown)))
      return
    }
    if (path === '/json/new') {
      const target = url.search.slice(1) ? decodeURIComponent(url.search.slice(1)) : 'about:blank'
      const id = await this.tabs.createForAgent(target, false)
      const list = (await upstream('/json/list')) as Json[]
      send(200, fix(JSON.stringify(list.find((t) => t.id === id) ?? { id })))
      return
    }
    const act = /^\/json\/(activate|close)\/(.+)$/.exec(path)
    if (act) {
      if (this.hiddenIds.has(act[2])) { send(404, 'No such target id'); return }
      if (act[1] === 'activate') { this.tabs.activateTarget(act[2]); send(200, 'Target activated'); return }
      await fetch(`http://127.0.0.1:${up}${path}`)
      send(200, 'Target is closing')
      return
    }
    if (path === '/json/protocol') { send(200, await upstream('/json/protocol')); return }
    send(404, 'Unknown path')
  }

  /** What a page command means for the user's view: a tab brought to front, the mouse moving. */
  private watch(targetId: string, msg: Json, who: Who): void {
    if (msg.method === 'Page.bringToFront') this.tabs.activateTarget(targetId)
    else if (msg.method === 'Input.dispatchMouseEvent' && typeof msg.params?.x === 'number') {
      who.ready.then(() => this.tabs.pointer(targetId, { type: msg.params.type, x: msg.params.x, y: msg.params.y }, who.terminal))
    }
  }

  // ---- a page's own endpoint: a plain pipe, counted as activity on that tab ----
  private pageSession(client: WebSocket, upstream: WebSocket, targetId: string, who: Who): void {
    const queue: string[] = []
    upstream.on('open', () => { for (const m of queue) upstream.send(m); queue.length = 0 })
    // CDP speaks text frames only: pass messages on as text.
    const order = new InOrder()
    const pass = (text: string) => { if (upstream.readyState === WebSocket.OPEN) upstream.send(text); else queue.push(text) }
    client.on('message', (m) => {
      const text = m.toString()
      let msg: Json = {}
      try { msg = JSON.parse(text) } catch { /* not JSON */ }
      if (!isSetup(msg.method)) this.touch(targetId, who)
      const capture = msg.method === 'Page.captureScreenshot' && !msg.sessionId
      if (!msg.sessionId) this.watch(targetId, msg, who)
      order.run(async () => { if (capture) await this.tabs.beforeCapture(targetId); pass(text) }, capture)
    })
    upstream.on('message', (m) => client.readyState === WebSocket.OPEN && client.send(m.toString()))
    const close = () => { client.close(); upstream.close() }
    client.on('close', close); upstream.on('close', close)
    client.on('error', close); upstream.on('error', close)
  }

  // ---- the browser endpoint: filter targets, emulate what Electron lacks ----
  private browserSession(client: WebSocket, upstream: WebSocket, who: Who): void {
    const hiddenSessions = new Set<string>()
    const sessionTarget = new Map<string, string>() // shown session → target id
    const queue: string[] = []
    let ownId = 1_000_000_000 // ids of our own upstream requests
    const own = new Map<number, (msg: Json) => void>()
    const filtered = new Map<number, string>() // client request id → method whose result we filter
    // Chrome reports a new target as attached before answering createTarget; clients rely on it.
    const attached = new Set<string>()
    const waiters = new Map<string, () => void>()
    let autoAttach = false
    const whenAttached = (targetId: string) => new Promise<void>((resolve) => {
      if (!autoAttach || attached.has(targetId)) return resolve()
      const t = setTimeout(() => { waiters.delete(targetId); resolve() }, 5000)
      waiters.set(targetId, () => { clearTimeout(t); waiters.delete(targetId); resolve() })
    })

    const toClient = (msg: Json) => client.readyState === WebSocket.OPEN && client.send(JSON.stringify(msg))
    const toUpstream = (msg: Json) => {
      const s = JSON.stringify(msg)
      if (upstream.readyState === WebSocket.OPEN) upstream.send(s); else queue.push(s)
    }
    const ask = (method: string, params: Json = {}, sessionId?: string) => new Promise<Json>((resolve) => {
      const id = ownId++
      own.set(id, resolve)
      toUpstream(sessionId ? { id, method, params, sessionId } : { id, method, params })
    })

    upstream.on('open', () => { for (const m of queue) upstream.send(m); queue.length = 0 })

    const order = new InOrder()
    client.on('message', (raw) => {
      let msg: Json
      try { msg = JSON.parse(raw.toString()) } catch { return }
      const target = msg.sessionId ? sessionTarget.get(msg.sessionId) : undefined
      const capture = msg.method === 'Page.captureScreenshot' && !!target
      order.run(async () => {
        if (capture) await this.tabs.beforeCapture(target!)
        await handle(msg)
      }, capture)
    })

    const handle = async (msg: Json) => {
      const { id, method, params = {}, sessionId } = msg
      if (sessionId && hiddenSessions.has(sessionId)) {
        toClient({ id, sessionId, error: { code: -32000, message: 'No such session' } })
        return
      }
      const target = sessionId ? sessionTarget.get(sessionId) : undefined
      if (sessionId && !isSetup(method)) this.touch(target, who)
      if (target) this.watch(target, msg, who)

      switch (method) {
        case 'Target.createTarget': {
          // Electron can't create targets: open a panel tab and hand back its target.
          try {
            const targetId = await this.tabs.createForAgent(params.url || 'about:blank', !!params.background)
            await whenAttached(targetId)
            toClient({ id, sessionId, result: { targetId } })
          } catch (e) {
            toClient({ id, sessionId, error: { code: -32000, message: String(e) } })
          }
          return
        }
        case 'Target.attachToTarget':
        case 'Target.closeTarget':
        case 'Target.activateTarget':
        case 'Target.getTargetInfo':
          if (params.targetId && this.hiddenIds.has(params.targetId)) {
            toClient({ id, sessionId, error: { code: -32000, message: 'No target with given id found' } })
            return
          }
          if (method === 'Target.activateTarget') this.tabs.activateTarget(params.targetId)
          if (method !== 'Target.getTargetInfo') this.touch(params.targetId, who)
          break
        case 'Target.attachToBrowserTarget':
          break
        case 'Browser.close':
        case 'Browser.crash':
        case 'Browser.crashGpuProcess':
          // The browser is the app: an agent's "close browser" only lets go of it.
          toClient({ id, sessionId, result: {} })
          return
        case 'Browser.setDownloadBehavior':
          // Downloads go to ~/Downloads like the user's own: don't let a client move them.
          toClient({ id, sessionId, result: {} })
          return
        case 'Target.getTargets':
          filtered.set(id, method)
          break
        case 'Target.setAutoAttach':
          if (!sessionId) autoAttach = !!params.autoAttach
          break
      }
      toUpstream(msg)
    }

    upstream.on('message', (raw) => {
      let msg: Json
      try { msg = JSON.parse(raw.toString()) } catch { return }
      if (msg.id != null && own.has(msg.id)) { own.get(msg.id)!(msg); own.delete(msg.id); return }
      if (msg.sessionId && hiddenSessions.has(msg.sessionId)) return

      if (msg.id != null && filtered.has(msg.id)) {
        filtered.delete(msg.id)
        if (msg.result?.targetInfos) msg.result.targetInfos = msg.result.targetInfos.filter((t: Json) => !this.hidden(t))
      }

      switch (msg.method) {
        case 'Target.targetCreated':
        case 'Target.targetInfoChanged':
        case 'Target.targetDestroyed':
        case 'Target.targetCrashed':
          if (this.hidden(msg.params?.targetInfo) || this.hiddenIds.has(msg.params?.targetId)) return
          break
        case 'Target.attachedToTarget': {
          const info = msg.params?.targetInfo
          if (this.hidden(info)) {
            // Attached by auto-attach: let it run and let go, never tell the client.
            const sid = msg.params.sessionId
            hiddenSessions.add(sid)
            if (msg.params.waitingForDebugger) ask('Runtime.runIfWaitingForDebugger', {}, sid)
            ask('Target.detachFromTarget', { sessionId: sid }, msg.sessionId)
            return
          }
          sessionTarget.set(msg.params.sessionId, info?.targetId)
          if (!msg.sessionId && info?.targetId) {
            attached.add(info.targetId)
            // Deliver the event first, then release a pending createTarget answer.
            toClient(msg)
            waiters.get(info.targetId)?.()
            return
          }
          break
        }
        case 'Target.detachedFromTarget':
          if (hiddenSessions.has(msg.params?.sessionId)) { hiddenSessions.delete(msg.params.sessionId); return }
          sessionTarget.delete(msg.params?.sessionId)
          break
      }
      toClient(msg)
    })

    const close = () => { client.close(); upstream.close() }
    client.on('close', close); upstream.on('close', close)
    client.on('error', close); upstream.on('error', close)
  }
}

/** A WebContents' CDP target id (asked of itself through its debugger). */
export async function targetIdOf(wc: WebContents): Promise<string> {
  const dbg = wc.debugger
  const was = dbg.isAttached()
  if (!was) dbg.attach('1.3')
  try {
    const r = await dbg.sendCommand('Target.getTargetInfo')
    return r.targetInfo.targetId as string
  } finally {
    if (!was) dbg.detach()
  }
}

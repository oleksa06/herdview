import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { homedir, userInfo } from 'node:os'
import { getSetting } from './settings'
import { basename } from 'node:path'
import { EventEmitter } from 'node:events'
import { RpcConn } from './rpc'
import type { HcState, HcTerminal, LayoutNode, NewKind, Space, Tab } from '../shared/types'

/** Herdr's layout document in the core: spaces → tabs → split tree of terminal blocks. */
interface DocNode { type?: string; content?: { terminal?: string }; children?: DocNode[]; size?: { weight?: number } }
interface DocSpace { id: string; name: string; folder?: string; machine?: string | null; tabs: { id: string; name: string; root: DocNode }[] }

const HOME = homedir()

/**
 * The shell for new terminals: the one chosen in Settings, else the user's login shell
 * (/etc/passwd). Not $SHELL or hc's own default: those are whatever started the app or the core.
 */
export function userShell(): string {
  const chosen = (getSetting('prefs') as { shell?: string } | null)?.shell
  if (chosen) return chosen
  try { return userInfo().shell || process.env.SHELL || '/bin/sh' } catch { return process.env.SHELL || '/bin/sh' }
}
const AGENT_CMD: Record<Exclude<NewKind, 'shell'>, string[]> = {
  claude: ['claude'],
  codex: ['codex', '--no-daemon'],
  pi: ['pi']
}

/** Herdr's split tree with only live terminals left; a split of one becomes that one. */
function prune(node: DocNode | undefined, keep: (a: string) => boolean): LayoutNode | null {
  if (!node) return null
  const weight = node.size?.weight ?? 1
  if (node.content?.terminal) return keep(node.content.terminal) ? { kind: 'term', address: node.content.terminal, weight } : null
  const children = (node.children ?? []).map((c) => prune(c, keep)).filter((c): c is LayoutNode => !!c)
  if (!children.length) return null
  if (children.length === 1) return { ...children[0], weight }
  return { kind: 'split', dir: node.type === 'column' ? 'column' : 'row', weight, children }
}

/** A terminal Herdr hasn't placed yet goes to the right, as Herdr's adoption does. */
function appendRight(layout: LayoutNode | null, address: string): LayoutNode {
  const leaf: LayoutNode = { kind: 'term', address, weight: 1 }
  if (!layout) return leaf
  if (layout.kind === 'split' && layout.dir === 'row') return { ...layout, children: [...layout.children, leaf] }
  return { kind: 'split', dir: 'row', weight: layout.weight, children: [{ ...layout, weight: 1 }, leaf] }
}

function blocks(node: DocNode | undefined, out: string[] = []): string[] {
  if (!node) return out
  if (node.content?.terminal) out.push(node.content.terminal)
  for (const c of node.children ?? []) blocks(c, out)
  return out
}

/**
 * Keeps a live picture of herdr-core: every terminal (events.subscribe) and Herdr's
 * `herdr-app` layout document, merged into spaces → tabs → terminals the way Herdr shows them.
 */
export class HcClient extends EventEmitter {
  // A subscribed connection only streams events, so requests get their own.
  private rpc: RpcConn | null = null
  private events: RpcConn | null = null
  private docConn: RpcConn | null = null
  private terminals = new Map<string, HcTerminal>()
  private doc: DocSpace[] = []
  private error: string | null = null
  private repoOf = new Map<string, string | null>() // cwd → repo root (null: not a repo)
  private emitTimer: NodeJS.Timeout | null = null
  private retry: NodeJS.Timeout | null = null

  start(): void {
    this.connect()
  }

  private connect(): void {
    this.retry = null
    const rpc = new RpcConn()
    const events = new RpcConn()
    const docConn = new RpcConn()
    this.rpc = rpc
    this.events = events
    this.docConn = docConn
    const fail = (e?: Error) => {
      if (this.rpc !== rpc) return
      this.error = e?.message ?? 'hc disconnected'
      rpc.close(); events.close(); docConn.close()
      this.rpc = this.events = this.docConn = null
      this.changed()
      this.retry ??= setTimeout(() => this.connect(), 3000)
    }
    rpc.on('close', fail)
    events.on('close', fail)
    docConn.on('close', fail)

    events.on('notification', (method: string, params: any) => {
      if (method === 'event') this.onEvent(params)
    })
    docConn.on('notification', (method: string, params: any) => {
      if (method === 'event' && params?.type === 'doc') this.loadDoc()
    })

    ;(async () => {
      await rpc.call('hello', {})
      await events.call('hello', {})
      await docConn.call('hello', {})
      const snap = await events.call<{ terminals: HcTerminal[] }>('events.subscribe', {})
      this.terminals.clear()
      for (const t of snap.terminals) this.terminals.set(t.address, t)
      await docConn.call('events.subscribe', { docs: ['herdr-app'] })
      await this.loadDoc()
      this.error = null
      this.changed()
    })().catch(fail)
  }

  private async loadDoc(): Promise<void> {
    try {
      const r = await this.rpc!.call<{ value: { spaces?: DocSpace[] } | null }>('doc.get', { name: 'herdr-app' })
      this.doc = r.value?.spaces ?? []
      this.changed()
    } catch { /* keep the last one */ }
  }

  private onEvent(ev: { type: string; terminal: string; data: any }): void {
    const { type, terminal: addr, data } = ev
    if (type === 'missed') { this.events?.close(new Error('missed events')); return }
    if (type === 'heartbeat' || !addr) return
    if (type === 'created') { this.terminals.set(addr, data); this.changed(); return }
    if (type === 'removed') { this.terminals.delete(addr); this.changed(); return }
    const t = this.terminals.get(addr)
    if (!t) return
    if (type === 'foreground') t.foreground = data
    else if (type === 'labels') t.labels = data.labels ?? t.labels
    else if (type === 'finished') Object.assign(t, data, { state: 'finished' })
    else {
      // status, turn, title, keep, lost, restarted, size: take the fresh record.
      this.rpc?.call<HcTerminal>('terminal.get', { terminal: addr })
        .then((fresh) => { if (this.terminals.has(addr)) { this.terminals.set(addr, { ...t, ...fresh }); this.changed() } })
        .catch(() => {})
      return
    }
    this.changed()
  }

  /** Coalesce bursts of events into one update for the window. */
  private changed(): void {
    if (this.emitTimer) return
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null
      this.emit('state', this.state())
    }, 40)
  }

  /** Where a terminal's program is now (its foreground's folder, else where it started). */
  private cwdOf(t: HcTerminal): string {
    return t.foreground?.cwd || t.cwd
  }

  /** A space nobody named is called after its first terminal's repo, else its folder (`~` at home). */
  private autoName(addr: string | undefined, fallback?: string): string {
    const t = addr ? this.terminals.get(addr) : undefined
    const cwd = t ? this.cwdOf(t) : fallback
    if (!cwd) return 'space'
    if (!this.repoOf.has(cwd)) {
      this.repoOf.set(cwd, null)
      execFile('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], (err, out) => {
        if (!err && out.trim()) { this.repoOf.set(cwd, out.trim()); this.changed() }
      })
    }
    const root = this.repoOf.get(cwd)
    if (root) return basename(root)
    if (cwd === HOME) return '~'
    return basename(cwd) || cwd
  }

  state(): HcState {
    const live = (a: string) => this.terminals.get(a)?.state === 'live'
    const placed = new Set<string>()
    const spaces: Space[] = []
    const byId = new Map<string, Space>()

    // 1. Herdr's own layout, in its order.
    for (const ds of this.doc) {
      const tabs: Tab[] = []
      for (const dt of ds.tabs ?? []) {
        const terms = blocks(dt.root).filter((a) => live(a) && !placed.has(a))
        terms.forEach((a) => placed.add(a))
        const set = new Set(terms)
        tabs.push({ id: dt.id, name: dt.name ?? '', terminals: terms, layout: prune(dt.root, (a) => set.has(a)) })
      }
      const s: Space = { id: ds.id, name: ds.name ?? '', named: !!ds.name, machine: ds.machine ?? null, tabs }
      spaces.push(s)
      byId.set(s.id, s)
    }

    // 2. Live terminals carrying Herdr labels that the layout doesn't have yet (Herdr adopts them).
    const rest = [...this.terminals.values()]
      .filter((t) => t.state === 'live' && !placed.has(t.address))
      .sort((a, b) => a.created_ms - b.created_ms)
    for (const t of rest) {
      const sid = t.labels?.['herdr.space'], tid = t.labels?.['herdr.tab']
      if (!sid || !tid) continue
      let s = byId.get(sid)
      if (!s) { s = { id: sid, name: '', named: false, machine: null, tabs: [] }; spaces.push(s); byId.set(sid, s) }
      let tab = s.tabs.find((x) => x.id === tid)
      if (!tab) { tab = { id: tid, name: '', terminals: [], layout: null }; s.tabs.push(tab) }
      tab.terminals.push(t.address)
      tab.layout = appendRight(tab.layout, t.address)
      placed.add(t.address)
    }

    // 3. Everything else that isn't someone's helper: one tab each in a loose group.
    const loose: Space = { id: 'loose', name: 'Other terminals', named: true, machine: null, tabs: [], loose: true }
    for (const t of rest) {
      if (placed.has(t.address)) continue
      if (t.parent && this.terminals.get(t.parent)?.state === 'live') continue // shown under its parent
      loose.tabs.push({ id: `loose-${t.address}`, name: '', terminals: [t.address], layout: { kind: 'term', address: t.address, weight: 1 } })
      placed.add(t.address)
    }

    // Tabs whose terminals all ended are closed; so are spaces left without tabs.
    const out = spaces
      .map((s) => ({ ...s, tabs: s.tabs.filter((t) => t.terminals.length) }))
      .filter((s) => s.tabs.length)
    for (const s of out) if (!s.named) s.name = this.autoName(s.tabs[0]?.terminals[0])
    if (loose.tabs.length) out.push(loose)

    return {
      connected: !!this.rpc && !this.error,
      error: this.error,
      home: HOME,
      spaces: out,
      terminals: Object.fromEntries(this.terminals)
    }
  }

  /** A new terminal: in a new tab of `space`, or in a new space. Herdr adopts it by its labels. */
  async create(kind: NewKind, space?: string): Promise<string> {
    if (!this.rpc) throw new Error('hc is not connected')
    const st = this.state()
    const sp = space ? st.spaces.find((s) => s.id === space && !s.loose) : undefined
    const first = sp?.tabs[0]?.terminals[0]
    const cwd = first && this.terminals.get(first) ? this.cwdOf(this.terminals.get(first)!) : HOME
    const shell = userShell()
    // Agents run inside the shell, so closing the agent leaves a shell in the tab (as Herdr does).
    const argv = kind === 'shell' ? [shell]
      : basename(shell) === 'fish'
        ? [shell, '-ic', 'command $argv[2..]; exec $argv[1] -i', shell, ...AGENT_CMD[kind]]
        : [shell, '-ic', '"$@"; exec "$0" -i', shell, ...AGENT_CMD[kind]]
    const r = await this.rpc.call<{ address: string }>('terminal.run', {
      argv,
      cwd,
      keep: true,
      no_parent: true,
      labels: {
        'herdr.space': sp?.id ?? 'sp' + randomBytes(16).toString('hex'),
        'herdr.tab': 'tb' + randomBytes(16).toString('hex')
      }
    })
    return r.address
  }

  /** A shell beside `addr`, in its tab and folder (Herdr lays it out to the right). */
  async split(addr: string): Promise<string> {
    const t = this.terminals.get(addr)
    if (!t || !this.rpc) throw new Error('no such terminal')
    const space = t.labels?.['herdr.space'] ?? this.state().spaces.find((s) => s.tabs.some((x) => x.terminals.includes(addr)))?.id
    const tab = t.labels?.['herdr.tab'] ?? this.state().spaces.flatMap((s) => s.tabs).find((x) => x.terminals.includes(addr))?.id
    const labels: Record<string, string> = {}
    if (space && space !== 'loose' && tab && !tab.startsWith('loose-')) { labels['herdr.space'] = space; labels['herdr.tab'] = tab }
    else {
      // A loose terminal: put both into a fresh space of their own.
      labels['herdr.space'] = 'sp' + randomBytes(16).toString('hex')
      labels['herdr.tab'] = 'tb' + randomBytes(16).toString('hex')
      await this.rpc.call('terminal.label', { terminal: addr, labels })
    }
    const r = await this.rpc.call<{ address: string }>('terminal.run', { argv: [userShell()], cwd: this.cwdOf(t), keep: true, no_parent: true, labels })
    return r.address
  }

  /** Closing a pane ends its terminal, as in Herdr. */
  async kill(addr: string): Promise<void> {
    await this.rpc?.call('terminal.kill', { terminal: addr })
  }

  /** Pin an agent to the top of the lists: Herdr's own label, so every Herdr client agrees. */
  async pin(addr: string, pinned: boolean): Promise<void> {
    await this.rpc?.call('terminal.label', { terminal: addr, labels: { 'herdr.pinned': pinned ? '1' : '' } })
  }

  /** The user looked at it: a finished turn stops counting as news (shared with Herdr). */
  async seen(addr: string): Promise<void> {
    const t = this.terminals.get(addr)
    if (!t || !this.rpc || t.labels?.['herdr.seen'] === String(t.turn)) return
    await this.rpc.call('terminal.label', { terminal: addr, labels: { 'herdr.seen': String(t.turn) } }).catch(() => {})
  }
}

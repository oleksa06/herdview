import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentChoice, NewKind } from '../shared/types'
import { GLOBAL_KEYS, keyLabel, keyName } from '../shared/keys'
import Sidebar, { type Selection } from './Sidebar'
import Terminal from './Terminal'
import Browser from './Browser'
import Files from './Files'
import Changes from './Changes'
import StatusBar from './StatusBar'
import Palette, { type Command } from './Palette'
import { leadOf, placeOf, programOf, statusOf, tabStatus, tabTitle, type Status } from './model'
import { useHc } from './useHc'
import { prune, setResizing } from './termPool'
import Settings from './Settings'
import { getPrefs, setPrefs, usePrefs } from './prefs'
import { chime } from './notify'

export const RECOMMENDED_SCALE = 1.15

type Panel = 'files' | 'changes' | 'browser'
type RightPanel = Panel | null
interface Widths { sidebar: number; browser: number; files: number; changes: number }

const setting = <T,>(key: string, fallback: T): T => (window.wb.settings.get(key) as T | null) ?? fallback
const tabCmd = (cmd: string, dir?: string) => window.dispatchEvent(new CustomEvent('wb:tab', { detail: { cmd, dir } }))
const PANEL_NAME: Record<Panel, string> = { browser: 'Browser', files: 'Files', changes: 'Changes' }
const PANEL_KEY: Record<Panel, string> = { browser: 'B', files: 'F', changes: 'G' } // Alt+Shift+…

/**
 * A drag handle between columns. Moves are applied once per frame, straight to a CSS
 * variable (no React render per move), so the columns and the live page follow smoothly.
 */
function Resizer({ onDrag, onStart, onEnd }: { onDrag: (dx: number) => void; onStart: () => void; onEnd: () => void }) {
  return (
    <div className="resizer" onPointerDown={(e) => {
      const x0 = e.clientX
      const el = e.currentTarget
      el.setPointerCapture(e.pointerId)
      onStart()
      let frame = 0, dx = 0
      const move = (ev: PointerEvent) => {
        dx = ev.clientX - x0
        frame ||= requestAnimationFrame(() => { frame = 0; onDrag(dx) })
      }
      const up = () => {
        el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up)
        if (frame) cancelAnimationFrame(frame)
        onDrag(dx)
        onEnd()
      }
      el.addEventListener('pointermove', move)
      el.addEventListener('pointerup', up)
    }} />
  )
}

export default function App() {
  const st = useHc()

  // ---- layout, all of it remembered between runs ----
  const [panel, setPanel] = useState<RightPanel>(() => {
    const saved = setting<RightPanel | 'none' | null>('panel', null)
    return saved === null ? 'browser' : saved === 'none' ? null : saved
  })
  useEffect(() => void window.wb.settings.set('panel', panel ?? 'none'), [panel])
  const toggle = (p: Panel) => setPanel((cur) => (cur === p ? null : p))

  const [widths, setWidths] = useState<Widths>(() => ({
    sidebar: 260, browser: Math.round(window.innerWidth * 0.42), files: 380, changes: 380, ...setting<Partial<Widths>>('widths', {})
  }))
  const [sidebarHidden, setSidebarHidden] = useState(() => setting('sidebarHidden', false))
  // Folded to a rail of tags (Ctrl+Shift+B, as in Herdr); "Hide sidebar" removes it.
  const [rail, setRail] = useState(() => setting('sidebarRail', false))
  useEffect(() => void window.wb.settings.set('sidebarRail', rail), [rail])
  useEffect(() => void window.wb.settings.set('sidebarHidden', sidebarHidden), [sidebarHidden])
  const [dragging, setDragging] = useState(false)
  const dragStart = useRef<Widths>(widths)
  // While dragging, widths live only in CSS variables on .cols; React hears the result once.
  const cols = useRef<HTMLDivElement>(null)
  const live = useRef<Widths>(widths)
  const startDrag = () => { dragStart.current = widths; live.current = widths; setDragging(true); setResizing(true) }
  const endDrag = () => {
    const w = live.current
    setWidths(w); window.wb.settings.set('widths', w)
    setDragging(false); setResizing(false)
  }
  const dragTo = (key: keyof Widths, px: number) => {
    live.current = { ...live.current, [key]: px }
    cols.current?.style.setProperty(key === 'sidebar' ? '--w-side' : '--w-right', px + 'px')
  }
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

  // Settings: UI scale and fonts apply to the whole window.
  const prefs = usePrefs()
  const zoom = prefs.uiScale
  useEffect(() => { window.wb.zoom.set(zoom) }, [zoom])
  useEffect(() => {
    const root = document.documentElement.style
    root.setProperty('--ui', `'${prefs.uiFont}', 'SF Pro Text', Inter, system-ui, sans-serif`)
    root.setProperty('--mono', `'${prefs.monoFont}', 'JetBrains Mono', monospace`)
  }, [prefs.uiFont, prefs.monoFont])
  const setZoom = (z: number | ((z: number) => number)) => {
    const next = typeof z === 'function' ? z(zoom) : z
    setPrefs({ uiScale: Math.round(Math.max(0.7, Math.min(2, next)) * 100) / 100 })
  }
  const [settingsOpen, setSettingsOpen] = useState(false)

  // ---- selection ----
  const [addressFocus, setAddressFocus] = useState(0)
  const [sel, setSel] = useState<Selection>(() => setting<Selection>('selection', { space: null, tab: null }))
  const [active, setActive] = useState<string | null>(null)
  const activeT = active ? st.terminals[active] : undefined
  const activeCwd = activeT ? activeT.foreground?.cwd || activeT.cwd : null
  const [peek, setPeek] = useState<string | null>(null)
  const [palette, setPalette] = useState(false)
  // Installed agents, hc templates and own commands, for the palette: looked up when it opens.
  const [choices, setChoices] = useState<AgentChoice[]>([])
  useEffect(() => { if (palette) window.wb.hc.agents().then(setChoices).catch(() => {}) }, [palette])

  const select = (space: string, tab: string) => {
    setPeek(null)
    const next = { space, tab }
    setSel(next)
    window.wb.settings.set('selection', next)
    const s = st.spaces.find((x) => x.id === space)
    const t = s?.tabs.find((x) => x.id === tab)
    const lead = t && leadOf(t, st)
    if (lead) window.wb.hc.seen(lead.address)
  }
  const showTerminal = (addr: string) => {
    const p = placeOf(addr, st)
    if (!p) return
    select(p.space, p.tab)
    if (p.helper) setPeek(addr)
  }

  const pending = useRef<string | null>(null)
  const create = async (kind: NewKind, space?: string) => {
    try { pending.current = await window.wb.hc.create(kind, space) } catch (e) { console.error(e) }
  }

  useEffect(() => {
    if (!st.connected) return
    prune(new Set(Object.values(st.terminals).filter((t) => t.state === 'live').map((t) => t.address)))
    if (pending.current) {
      for (const s of st.spaces) for (const t of s.tabs) {
        if (t.terminals.includes(pending.current)) { pending.current = null; select(s.id, t.id); return }
      }
    }
    const s = st.spaces.find((x) => x.id === sel.space)
    if (s?.tabs.some((t) => t.id === sel.tab)) return
    const fb = s ?? st.spaces[0]
    if (fb) select(fb.id, fb.tabs[0].id)
    else if (sel.space) setSel({ space: null, tab: null })
  }, [st])

  // ---- notifications: an agent finished or needs you ----
  // Looking at that session (window focused, its tab shown): nothing. Anywhere else — another
  // session, another app: a sound and a system notification; clicking it goes there.
  const lastStatus = useRef<Map<string, Status | null> | null>(null)
  const notifyRef = useRef<(addr: string, kind: 'done' | 'blocked') => void>(() => {})
  notifyRef.current = (addr, kind) => {
    const p = getPrefs()
    if (kind === 'done' ? !p.notifyDone : !p.notifyBlocked) return
    const t = st.terminals[addr]
    const place = placeOf(addr, st)
    const space = place && st.spaces.find((s) => s.id === place.space)
    const tabIdx = space?.tabs.findIndex((x) => x.id === place!.tab) ?? -1
    const tab = space && tabIdx >= 0 ? space.tabs[tabIdx] : null
    const looking = document.hasFocus() && (peek === addr || (!!tab && tab.id === sel.tab && tab.terminals.includes(addr)))
    if (looking) return
    if (p.notifySound) chime(kind, p.notifyVolume)
    if (!p.notifyDesktop) return
    const prog = programOf(t)
    const title = `${prog.label}${tab ? ' · ' + tabTitle(tab, tabIdx, st) : ''}`
    // What it asks, when it says (Claude Code: "answer: Which colour…? (Red · Blue)").
    const detail = kind === 'blocked' && t?.status?.msg ? t.status.msg.replace(/^answer:\s*/i, '') : null
    const body = [`${kind === 'done' ? 'Finished' : 'Needs you'}${space ? ' — ' + space.name : ''}`, detail].filter(Boolean).join('\n')
    const n = new Notification(title, { body, silent: true, tag: addr })
    n.onclick = () => { window.wb.win.focus(); showTerminal(addr) }
  }
  // A page needs a person (CAPTCHA, Cloudflare): show the browser there, and call the user —
  // a sound always, a system notification when they're in another app.
  const humanRef = useRef<(e: { id: number; service: string; terminal: string | null }) => void>(() => {})
  humanRef.current = ({ service, terminal }) => {
    setPanel('browser')
    const p = getPrefs()
    if (!p.notifyBlocked) return
    if (p.notifySound) chime('blocked', p.notifyVolume)
    if (!p.notifyDesktop || document.hasFocus()) return
    const who = terminal ? programOf(st.terminals[terminal]).label : null
    const n = new Notification(`${service} check`, { body: `${who ? who + ' needs' : 'A page needs'} you to complete it in the browser`, silent: true, tag: 'human' })
    n.onclick = () => { window.wb.win.focus(); setPanel('browser') }
  }
  useEffect(() => window.wb.browser.onNeedsHuman((e) => humanRef.current(e)), [])

  useEffect(() => {
    if (!st.connected) return
    const now = new Map<string, Status | null>()
    for (const t of Object.values(st.terminals)) if (t.state === 'live') now.set(t.address, statusOf(t))
    const before = lastStatus.current
    lastStatus.current = now
    if (!before) return // the first picture is not news
    for (const [addr, s] of now) {
      const was = before.get(addr)
      if (s === was) continue
      if (s === 'blocked') notifyRef.current(addr, 'blocked')
      else if (s === 'done' && was === 'working') notifyRef.current(addr, 'done')
    }
  }, [st])
  // ---- commands: keys (here and from inside pages) and the palette run these ----
  const space = st.spaces.find((s) => s.id === sel.space)
  const realSpace = space && !space.loose ? space.id : undefined
  const step = <T,>(list: T[], cur: number, d: number) => list[(cur + d + list.length) % list.length]
  const agentTabs = () => st.spaces.flatMap((s) => s.tabs.filter((t) => tabStatus(t, st)).map((t) => ({ s: s.id, t: t.id })))

  const run = (cmd: string) => {
    const [name, arg] = cmd.split(':')
    switch (name) {
      case 'app.palette': setPalette((p) => !p); break
      case 'app.settings': setSettingsOpen((o) => !o); break
      case 'tab.new': create('shell', realSpace); break
      case 'space.new': create('shell'); break
      case 'tab.close': tabCmd('tab.close'); break
      case 'pane.split': tabCmd('pane.split'); break
      case 'pane.close': tabCmd('pane.close'); break
      case 'pane.go': tabCmd('pane.go', arg); break
      case 'layout.toggle': if (sidebarHidden) { setSidebarHidden(false); setRail(false) } else setRail((r) => !r); break
      case 'panel.toggle': toggle(arg as Panel); break
      case 'tab.next': case 'tab.prev': {
        if (!space?.tabs.length) break
        const i = space.tabs.findIndex((t) => t.id === sel.tab)
        select(space.id, step(space.tabs, i, name === 'tab.next' ? 1 : -1).id); break
      }
      case 'tab.select': {
        const t = space?.tabs[Number(arg) - 1]
        if (space && t) select(space.id, t.id); break
      }
      case 'space.next': case 'space.prev': {
        if (!st.spaces.length) break
        const i = st.spaces.findIndex((s) => s.id === sel.space)
        const s = step(st.spaces, i, name === 'space.next' ? 1 : -1)
        select(s.id, s.tabs[0].id); break
      }
      case 'space.select': {
        const s = st.spaces[Number(arg) - 1]
        if (s) select(s.id, s.tabs[0].id); break
      }
      case 'agent.next': case 'agent.prev': {
        const list = agentTabs()
        if (!list.length) break
        const i = list.findIndex((x) => x.s === sel.space && x.t === sel.tab)
        const x = i < 0 ? list[0] : step(list, i, name === 'agent.next' ? 1 : -1)
        select(x.s, x.t); break
      }
      case 'app.zoom_in': setZoom((z) => Math.min(2, +(z + 0.1).toFixed(2))); break
      case 'app.zoom_out': setZoom((z) => Math.max(0.6, +(z - 0.1).toFixed(2))); break
      case 'app.zoom_reset': setZoom(RECOMMENDED_SCALE); break
    }
  }
  const runRef = useRef(run)
  runRef.current = run

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const cmd = GLOBAL_KEYS[keyName(e)]
      if (!cmd) return
      e.preventDefault()
      e.stopPropagation() // before xterm sees it
      runRef.current(cmd)
    }
    window.addEventListener('keydown', onKey, true)
    const off = window.wb.browser.onCommand((cmd) => {
      if (cmd === 'show') setPanel('browser')
      else if (cmd === 'focus-address') { setPanel('browser'); setAddressFocus((n) => n + 1) }
      else if (cmd.startsWith('cmd:')) runRef.current(cmd.slice(4))
    })
    return () => { window.removeEventListener('keydown', onKey, true); off() }
  }, [])

  const commands = useMemo<Command[]>(() => {
    const k = (c: string) => keyLabel(c)
    const list: Command[] = [
      { id: 'tab.new', label: 'New tab: terminal', hint: k('tab.new'), run: () => create('shell', realSpace) },
      ...choices.map((c) => ({ id: 'tab.' + c.key, label: `New tab: ${c.label}`, hint: c.hint, run: () => create(c.key, realSpace) })),
      { id: 'space.new', label: 'New space: terminal', hint: k('space.new'), run: () => create('shell') },
      ...choices.map((c) => ({ id: 'space.' + c.key, label: `New space: ${c.label}`, hint: c.hint, run: () => create(c.key) })),
      { id: 'pane.split', label: 'Split right', hint: k('pane.split:right'), run: () => run('pane.split') },
      { id: 'pane.close', label: 'Close terminal pane', hint: k('pane.close'), run: () => run('pane.close') },
      { id: 'tab.close', label: 'Close tab', hint: k('tab.close'), run: () => run('tab.close') },
      ...(['browser', 'files', 'changes'] as Panel[]).map((p) => ({
        id: 'panel.' + p, label: `${panel === p ? 'Hide' : 'Show'} ${PANEL_NAME[p]}`, hint: k('panel.toggle:' + p), run: () => toggle(p)
      })),
      { id: 'sidebar', label: sidebarHidden ? 'Show sidebar' : 'Hide sidebar', run: () => setSidebarHidden((h) => !h) },
      { id: 'sidebar.rail', label: rail ? 'Expand sidebar' : 'Fold sidebar to a rail', hint: k('layout.toggle:sidebar'), run: () => { setSidebarHidden(false); setRail((r) => !r) } },
      { id: 'view.projects', label: 'Sidebar: projects', run: () => window.dispatchEvent(new CustomEvent('wb:sidebar', { detail: 'projects' })) },
      { id: 'view.sessions', label: 'Sidebar: sessions', run: () => window.dispatchEvent(new CustomEvent('wb:sidebar', { detail: 'sessions' })) },
      { id: 'browser.new', label: 'Browser: new tab', run: () => { setPanel('browser'); window.wb.browser.create().then(() => setAddressFocus((n) => n + 1)) } },
      { id: 'browser.address', label: 'Browser: address bar', hint: 'Ctrl+L', run: () => { setPanel('browser'); setAddressFocus((n) => n + 1) } },
      { id: 'zoom.in', label: 'Zoom in', hint: k('app.zoom_in'), run: () => run('app.zoom_in') },
      { id: 'zoom.out', label: 'Zoom out', hint: k('app.zoom_out'), run: () => run('app.zoom_out') },
      { id: 'settings', label: 'Settings', hint: k('app.settings'), run: () => setSettingsOpen(true) },
      { id: 'zoom.reset', label: 'Reset zoom', hint: k('app.zoom_reset'), run: () => run('app.zoom_reset') },
      { id: 'widths.reset', label: 'Reset column widths', run: () => { const w = { sidebar: 260, browser: Math.round(window.innerWidth * 0.42), files: 380, changes: 380 }; setWidths(w); window.wb.settings.set('widths', w) } }
    ]
    // Every tab, to jump to by name.
    for (const s of st.spaces) s.tabs.forEach((t, i) => {
      const lead = leadOf(t, st)
      list.push({
        id: 'go.' + t.id, group: s.name, label: tabTitle(t, i, st),
        hint: [programOf(lead).agent ? programOf(lead).label : null, lead?.address].filter(Boolean).join(' · '),
        run: () => select(s.id, t.id)
      })
    })
    return list
  }, [st, sel, panel, sidebarHidden, rail, realSpace, choices])

  const right = panel ? widths[panel] : 0
  return (
    <div className="app">
      <header className="topbar">
        <span className="appname">
          {/* the app icon's mark: an H whose crossbar is the herd, the orange one being watched */}
          <svg className="logo" viewBox="0 0 12 12" aria-hidden="true" shapeRendering="crispEdges">
            <rect x="0" y="0" width="2" height="12" fill="currentColor" />
            <rect x="10" y="0" width="2" height="12" fill="currentColor" />
            <rect x="2.5" y="5" width="2" height="2" fill="currentColor" />
            <rect x="5" y="5" width="2" height="2" fill="currentColor" />
            <rect x="7.5" y="5" width="2" height="2" fill="var(--claude)" />
          </svg>
          Herdview
        </span>
        <button className="tpal" onClick={() => setPalette(true)} title="Command palette">Commands <span>Ctrl+Shift+P</span></button>
        <div className="spacer" />
        <button className="ttab" onClick={() => setSettingsOpen(true)} title="Settings (Ctrl+,)"><span className="tkey">[,]</span>Settings</button>
        {(['files', 'changes', 'browser'] as Panel[]).map((p) => (
          <button key={p} className={`ttab ${panel === p ? 'on' : ''}`} onClick={() => toggle(p)}
            title={keyLabel('panel.toggle:' + p) ?? ''}><span className="tkey">[{PANEL_KEY[p]}]</span>{PANEL_NAME[p]}</button>
        ))}
      </header>
      <div ref={cols} className={`cols ${dragging ? 'dragging' : ''}`}
        style={{ ['--w-side' as string]: widths.sidebar + 'px', ['--w-right' as string]: right + 'px' }}>
        {!sidebarHidden && <>
          <Sidebar st={st} sel={sel} onSelect={select} onCreate={create} width="var(--w-side)" rail={rail} onRail={setRail}
            onPeek={(space, tab, addr) => { select(space, tab); setPeek(addr) }} />
          {!rail && <Resizer onStart={startDrag} onEnd={endDrag}
            onDrag={(dx) => dragTo('sidebar', clamp(dragStart.current.sidebar + dx, 160, 520))} />}
        </>}
        <Terminal st={st} sel={sel} onSelect={select} onCreate={create} peek={peek} onPeekClose={() => setPeek(null)} onActive={setActive} />
        {panel && <Resizer onStart={startDrag} onEnd={endDrag}
          onDrag={(dx) => dragTo(panel, clamp(dragStart.current[panel] - dx, 260, window.innerWidth / zoom - 420))} />}
        {panel === 'files' && <Files cwd={activeCwd} home={st.home} width="var(--w-right)" />}
        {panel === 'changes' && <Changes cwd={activeCwd} width="var(--w-right)" />}
        {panel === 'browser' && <Browser addressFocus={addressFocus} hc={st} onShowTerminal={showTerminal}
          covered={palette || settingsOpen} width="var(--w-right)" zoom={zoom} />}
      </div>
      <StatusBar st={st} />
      {settingsOpen && <Settings onClose={() => { setSettingsOpen(false); tabCmd('focus') }} />}
      {palette && <Palette commands={commands} onClose={() => { setPalette(false); tabCmd('focus') }} />}
    </div>
  )
}

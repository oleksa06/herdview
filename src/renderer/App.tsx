import { useEffect, useRef, useState } from 'react'
import type { NewKind } from '../shared/types'
import Sidebar, { type Selection } from './Sidebar'
import Terminal from './Terminal'
import Browser from './Browser'
import Files from './Files'
import Changes from './Changes'
import StatusBar from './StatusBar'
import { leadOf, placeOf } from './model'
import { useHc } from './useHc'
import { prune } from './termPool'

type RightPanel = 'files' | 'changes' | 'browser' | null

export default function App() {
  const st = useHc()

  // Which right-hand panel is open (or none) survives restarts.
  const [panel, setPanel] = useState<RightPanel>(() => {
    const saved = window.wb.settings.get('panel') as RightPanel | 'none' | null
    return saved === null ? 'browser' : saved === 'none' ? null : saved
  })
  useEffect(() => void window.wb.settings.set('panel', panel ?? 'none'), [panel])
  const toggle = (p: Exclude<RightPanel, null>) => setPanel((cur) => (cur === p ? null : p))

  // Commands from the browser (keys pressed inside a page, links from terminals).
  const [addressFocus, setAddressFocus] = useState(0)
  useEffect(() => window.wb.browser.onCommand((cmd) => {
    if (cmd === 'show') setPanel('browser')
    if (cmd === 'focus-address') { setPanel('browser'); setAddressFocus((n) => n + 1) }
  }), [])

  // The shown space and tab; also survives restarts.
  const [sel, setSel] = useState<Selection>(
    () => (window.wb.settings.get('selection') as Selection) ?? { space: null, tab: null }
  )
  // The terminal with the keyboard; Files shows its folder.
  const [active, setActive] = useState<string | null>(null)
  const activeT = active ? st.terminals[active] : undefined
  const activeCwd = activeT ? activeT.foreground?.cwd || activeT.cwd : null

  // A sub-agent shown over the panes (Herdr's peek); any other selection hides it.
  const [peek, setPeek] = useState<string | null>(null)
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

  // Jump to a terminal (from the browser's "agent works here" bar); a helper opens as a peek.
  const showTerminal = (addr: string) => {
    const p = placeOf(addr, st)
    if (!p) return
    select(p.space, p.tab)
    if (p.helper) setPeek(addr)
  }

  // A terminal we just opened: show its tab as soon as it appears.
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
    // The selected tab is gone: fall back to its space's first tab, else the first space.
    const s = st.spaces.find((x) => x.id === sel.space)
    if (s?.tabs.some((t) => t.id === sel.tab)) return
    const fb = s ?? st.spaces[0]
    if (fb) select(fb.id, fb.tabs[0].id)
    else if (sel.space) setSel({ space: null, tab: null })
  }, [st])

  return (
    <div className="app">
      <header className="topbar">
        <span className="appname">workbench</span>
        <div className="spacer" />
        <button className={`ttab ${panel === 'files' ? 'on' : ''}`} onClick={() => toggle('files')}>Files</button>
        <button className={`ttab ${panel === 'changes' ? 'on' : ''}`} onClick={() => toggle('changes')}>Changes</button>
        <button className={`ttab ${panel === 'browser' ? 'on' : ''}`} onClick={() => toggle('browser')}>Browser</button>
      </header>
      <div className="cols">
        <Sidebar st={st} sel={sel} onSelect={select} onCreate={create}
          onPeek={(space, tab, addr) => { select(space, tab); setPeek(addr) }} />
        <Terminal st={st} sel={sel} onSelect={select} onCreate={create} peek={peek} onPeekClose={() => setPeek(null)} onActive={setActive} />
        {panel === 'files' && <Files cwd={activeCwd} home={st.home} />}
        {panel === 'changes' && <Changes cwd={activeCwd} />}
        {panel === 'browser' && <Browser addressFocus={addressFocus} hc={st} onShowTerminal={showTerminal} />}
      </div>
      <StatusBar st={st} />
    </div>
  )
}

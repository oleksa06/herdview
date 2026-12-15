import { useEffect, useState } from 'react'
import type { HcState, LayoutNode, NewKind, Tab } from '../shared/types'
import NewMenu from './NewMenu'
import type { Selection } from './Sidebar'
import TermPane from './TermPane'
import Tag from './Tag'
import { focus as focusTerm } from './termPool'
import { getPrefs } from './prefs'
import { leadOf, programOf, statusOf, tabStatus, tabTitle } from './model'

interface Props {
  st: HcState
  sel: Selection
  onSelect: (space: string, tab: string) => void
  onCreate: (kind: NewKind, space?: string) => void
  /** A sub-agent shown over the panes for a look (it has no pane of its own). */
  peek: string | null
  onPeekClose: () => void
  /** The terminal that has the keyboard (Files and Changes follow its folder). */
  onActive: (addr: string | null) => void
  /** Drawn over the terminals (toasts): the browser page beside can't be drawn over. */
  children?: React.ReactNode
}

/** Closing a tab ends its terminals (their helpers end with them); Herdr then drops the tab. */
function closeTab(tab: Tab, st: HcState): void {
  const agents = tab.terminals.map((a) => st.terminals[a]).filter((t) => programOf(t).agent)
  if (agents.length && getPrefs().confirmCloseAgents) {
    const names = agents.map((t) => `${programOf(t).label} (${t.address})`).join(', ')
    if (!window.confirm(`Close this tab? This ends ${names}.`)) return
  }
  for (const a of tab.terminals) window.wb.hc.kill(a)
}

/** The tab bar of the shown space and, below it, the selected tab's terminals (xterm: step 3). */
export default function Terminal({ st, sel, onSelect, onCreate, peek, onPeekClose, onActive, children }: Props) {
  const [menu, setMenu] = useState(false)
  const space = st.spaces.find((s) => s.id === sel.space)
  const tab = space?.tabs.find((t) => t.id === sel.tab)

  // The focused pane of each tab; by default the tab's lead (its agent, else first terminal).
  const [focusOf, setFocusOf] = useState<Record<string, string>>({})
  const focused = tab && (tab.terminals.includes(focusOf[tab.id]) ? focusOf[tab.id] : leadOf(tab, st)?.address)
  const focusPane = (addr: string) => tab && setFocusOf((f) => ({ ...f, [tab.id]: addr }))

  useEffect(() => onActive(focused ?? null), [focused])

  // Selecting a tab (sidebar, keys, palette) gives its terminal the keyboard.
  useEffect(() => { if (focused && !peek) setTimeout(() => focusTerm(focused)) }, [sel.tab, focused, peek])

  // Commands for the shown tab (keys and palette, see App): split, close, move between panes.
  useEffect(() => {
    const on = (e: Event) => {
      const { cmd, dir } = (e as CustomEvent<{ cmd: string; dir?: string }>).detail
      if (!tab) return
      if (cmd === 'tab.close') closeTab(tab, st)
      else if (cmd === 'focus' && focused) focusTerm(focused)
      else if (cmd === 'pane.split' && focused) window.wb.hc.split(focused)
      else if (cmd === 'pane.close' && focused) {
        const t = st.terminals[focused]
        if (programOf(t).agent && getPrefs().confirmCloseAgents && !window.confirm(`Close ${programOf(t).label} (${focused})? Its terminal ends.`)) return
        window.wb.hc.kill(focused)
      } else if (cmd === 'pane.go' && focused) {
        // The nearest pane on that side, by where the panes are on screen.
        const rect = (a: string) => document.querySelector(`.pane[data-addr="${a}"]`)?.getBoundingClientRect()
        const from = rect(focused)
        if (!from) return
        const cx = from.left + from.width / 2, cy = from.top + from.height / 2
        let best: string | null = null, bestD = Infinity
        for (const a of tab.terminals) {
          const r = rect(a)
          if (!r || a === focused) continue
          const x = r.left + r.width / 2, y = r.top + r.height / 2
          const ok = dir === 'left' ? x < cx - 1 : dir === 'right' ? x > cx + 1 : dir === 'up' ? y < cy - 1 : y > cy + 1
          const d = Math.hypot(x - cx, y - cy)
          if (ok && d < bestD) { best = a; bestD = d }
        }
        if (best) { focusPane(best); focusTerm(best) }
      }
    }
    window.addEventListener('wb:tab', on)
    return () => window.removeEventListener('wb:tab', on)
  }, [tab, st, focused])

  // Looking at a finished agent turns its "done" into idle (shared with Herdr).
  const focusedStatus = focused ? statusOf(st.terminals[focused]) : null
  useEffect(() => { if (focused && focusedStatus === 'done') window.wb.hc.seen(focused) }, [focused, focusedStatus])

  const render = (n: LayoutNode): React.ReactNode =>
    n.kind === 'term' ? (
      <div key={n.address} className="cell" style={{ flex: n.weight }}>
        <TermPane st={st} address={n.address} focused={n.address === focused}
          onFocus={() => focusPane(n.address)} canClose />
      </div>
    ) : (
      <div key={n.children.map((c) => (c.kind === 'term' ? c.address : '')).join('-')}
        className={`cell split split-${n.dir}`} style={{ flex: n.weight }}>
        {n.children.map(render)}
      </div>
    )

  return (
    <main className="term">
      <div className="tabbar">
        {space?.tabs.map((t, i) => {
          const status = tabStatus(t, st)
          const lead = st.terminals[t.terminals[0]]
          return (
            <div key={t.id} role="button" className={`wtab ${t.id === sel.tab ? 'on' : ''}`}
              onClick={() => onSelect(space.id, t.id)}
              onAuxClick={(e) => { if (e.button === 1) closeTab(t, st) }}>
              <Tag t={leadOf(t, st) ?? lead} status={status} />
              <span className="wtitle">{tabTitle(t, i, st)}</span>
              {status === 'blocked' && <span className="badge blocked">!</span>}
              <button className="wclose" title="Close tab (middle click works too)"
                onClick={(e) => { e.stopPropagation(); closeTab(t, st) }}>✕</button>
            </div>
          )
        })}
        {space && !space.loose && (
          <span className="wtab-add">
            <button onClick={() => setMenu(!menu)} title="New tab">+</button>
            {menu && <NewMenu title="New tab" onClose={() => setMenu(false)} onPick={(k) => onCreate(k, space.id)} />}
          </span>
        )}
      </div>
      {tab?.layout ? (
        <div className="panes">
          {render(tab.layout)}
          {peek && st.terminals[peek]?.state === 'live' && (
            <div className="peek">
              <TermPane st={st} address={peek} focused onFocus={() => {}} canClose={false} onDismiss={onPeekClose} />
            </div>
          )}
        </div>
      ) : (
        <div className="tplaceholder">Pick a tab on the left or open a new one</div>
      )}
      {children}
    </main>
  )
}

import { useEffect, useState } from 'react'
import type { HcState, LayoutNode, NewKind } from '../shared/types'
import NewMenu from './NewMenu'
import type { Selection } from './Sidebar'
import TermPane from './TermPane'
import { leadOf, programOf, statusOf, tabStatus, tabTitle } from './model'

interface Props {
  st: HcState
  sel: Selection
  onSelect: (space: string, tab: string) => void
  onCreate: (kind: NewKind, space?: string) => void
}

/** The tab bar of the shown space and, below it, the selected tab's terminals (xterm: step 3). */
export default function Terminal({ st, sel, onSelect, onCreate }: Props) {
  const [menu, setMenu] = useState(false)
  const space = st.spaces.find((s) => s.id === sel.space)
  const tab = space?.tabs.find((t) => t.id === sel.tab)

  // The focused pane of each tab; by default the tab's lead (its agent, else first terminal).
  const [focusOf, setFocusOf] = useState<Record<string, string>>({})
  const focused = tab && (tab.terminals.includes(focusOf[tab.id]) ? focusOf[tab.id] : leadOf(tab, st)?.address)
  const focusPane = (addr: string) => tab && setFocusOf((f) => ({ ...f, [tab.id]: addr }))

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
            <button key={t.id} className={`wtab ${t.id === sel.tab ? 'on' : ''}`} onClick={() => onSelect(space.id, t.id)}>
              <span className={`dot ${status === 'working' ? 'pulse' : ''}`}
                style={{ background: programOf(lead).agent ? programOf(lead).color : 'var(--line2)' }} />
              {tabTitle(t, i, st)}
              {status === 'blocked' && <span className="badge blocked">!</span>}
            </button>
          )
        })}
        {space && !space.loose && (
          <span className="wtab-add">
            <button onClick={() => setMenu(!menu)} title="Новая вкладка">+</button>
            {menu && <NewMenu title="Новая вкладка" onClose={() => setMenu(false)} onPick={(k) => onCreate(k, space.id)} />}
          </span>
        )}
      </div>
      {tab?.layout ? (
        <div className="panes">{render(tab.layout)}</div>
      ) : (
        <div className="tplaceholder">Выбери вкладку слева или открой новую</div>
      )}
    </main>
  )
}

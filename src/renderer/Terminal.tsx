import { useState } from 'react'
import type { HcState, NewKind } from '../shared/types'
import NewMenu from './NewMenu'
import type { Selection } from './Sidebar'
import { programOf, tabStatus, tabTitle } from './model'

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
      {tab ? (
        <div className="tplaceholder">
          {tab.terminals.map((a) => {
            const t = st.terminals[a]
            return (
              <div key={a}>
                <b>{a}</b> · {programOf(t).label} · {t?.foreground?.cwd ?? t?.cwd}
              </div>
            )
          })}
          <div className="tnote">живой терминал (xterm.js + hc attach) — шаг 3</div>
        </div>
      ) : (
        <div className="tplaceholder">Выбери вкладку слева или открой новую</div>
      )}
    </main>
  )
}

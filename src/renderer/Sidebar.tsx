import { useEffect, useState } from 'react'
import type { HcState, HcTerminal, NewKind, Space, Tab } from '../shared/types'
import NewMenu from './NewMenu'
import Tag from './Tag'
import { useNow } from './useHc'
import {
  STATUS_WORD, type Status, helpers, leadOf, programOf, since, spaceStatus, statusOf, tabStatus, tabTitle
} from './model'

export interface Selection { space: string | null; tab: string | null }

interface Props {
  st: HcState
  sel: Selection
  onSelect: (space: string, tab: string) => void
  onCreate: (kind: NewKind, space?: string) => void
  onPeek: (space: string, tab: string, addr: string) => void
  width: number | string
}

type View = 'projects' | 'sessions'
const SECTIONS: { status: Status; label: string }[] = [
  { status: 'blocked', label: 'Needs you' },
  { status: 'done', label: 'Done' },
  { status: 'working', label: 'Working' },
  { status: 'idle', label: 'Idle' }
]

function Badge({ status, at, now }: { status: Status | null; at?: number | null; now: number }) {
  if (!status) return null
  if (status === 'idle') return <span className="badge idle">{since(at, now)}</span>
  return <span className={`badge ${status}`}>{STATUS_WORD[status]}</span>
}

const Dot = ({ t, status }: { t: HcTerminal | undefined; status: Status | null }) => <Tag t={t} status={status} />

export default function Sidebar({ st, sel, onSelect, onCreate, onPeek, width }: Props) {
  const now = useNow()
  const [view, setView] = useState<View>(() => (window.wb.settings.get('sidebar.view') as View) ?? 'projects')
  const [menu, setMenu] = useState<string | null>(null) // space id, or 'new' for a new space
  const [idleOpen, setIdleOpen] = useState<boolean>(() => (window.wb.settings.get('sidebar.idleOpen') as boolean) ?? true)

  const pickView = (v: View) => { setView(v); window.wb.settings.set('sidebar.view', v) }
  useEffect(() => {
    const on = (e: Event) => pickView((e as CustomEvent<View>).detail)
    window.addEventListener('wb:sidebar', on)
    return () => window.removeEventListener('wb:sidebar', on)
  }, [])
  const toggleIdle = () => { setIdleOpen(!idleOpen); window.wb.settings.set('sidebar.idleOpen', !idleOpen) }

  const tabRow = (space: Space, tab: Tab, index: number, withSpace = false) => {
    const lead = leadOf(tab, st)
    const status = tabStatus(tab, st)
    const on = sel.space === space.id && sel.tab === tab.id
    const kids = tab.terminals.flatMap((a) => helpers(a, st))
    return (
      <div key={tab.id}>
        <div className={`row ${on ? 'on' : ''}`} onClick={() => onSelect(space.id, tab.id)}
          title={`${lead?.address ?? ''} · ${lead?.foreground?.cwd ?? lead?.cwd ?? ''}`}>
          <Dot t={lead} status={status} />
          <span className="rname">{tabTitle(tab, index, st)}</span>
          {withSpace && <span className="rspace">{space.name}</span>}
          {tab.terminals.length > 1 && <span className="rcount">{tab.terminals.length}</span>}
          <Badge status={status} at={lead?.status_ms} now={now} />
        </div>
        {kids.map(({ t, depth }) => (
          <div key={t.address} className="row sub" style={{ paddingLeft: 18 + depth * 14 }}
            onClick={() => onPeek(space.id, tab.id, t.address)} title={`${t.address} — peek`}>
            <Dot t={t} status={statusOf(t)} />
            <span className="rname">{t.name || programOf(t).label}</span>
            <Badge status={statusOf(t)} at={t.status_ms} now={now} />
          </div>
        ))}
      </div>
    )
  }

  const projects = () =>
    st.spaces.map((space) => {
      const status = spaceStatus(space, st)
      return (
        <div key={space.id} className="space">
          <div className={`shead ${sel.space === space.id ? 'on' : ''}`}>
            <span className={`sdot ${status ?? ''}`} />
            <span className="sname" title={space.id}>{space.name}</span>
            {!space.loose && (
              <button className="sadd" title="New tab here" onClick={() => setMenu(menu === space.id ? null : space.id)}>+</button>
            )}
            {menu === space.id && (
              <NewMenu title="New tab" onClose={() => setMenu(null)} onPick={(k) => onCreate(k, space.id)} />
            )}
          </div>
          {space.tabs.map((tab, i) => tabRow(space, tab, i))}
        </div>
      )
    })

  const sessions = () => {
    // Every tab with an agent, under the most urgent status of it and its helpers.
    const rows = st.spaces.flatMap((space) =>
      space.tabs.map((tab, i) => ({ space, tab, i, status: tabStatus(tab, st) })).filter((r) => r.status)
    )
    return SECTIONS.map(({ status, label }) => {
      const list = rows.filter((r) => r.status === status)
        .sort((a, b) => (leadOf(b.tab, st)?.status_ms ?? 0) - (leadOf(a.tab, st)?.status_ms ?? 0))
      if (!list.length) return null
      const folded = status === 'idle' && !idleOpen
      return (
        <div key={status} className="space">
          <div className={`shead section ${status}`} onClick={status === 'idle' ? toggleIdle : undefined}>
            <span className="sname">{label}</span>
            <span className="scount">{list.length}</span>
            {status === 'idle' && <span className="fold">{folded ? '▸' : '▾'}</span>}
          </div>
          {!folded && list.map((r) => tabRow(r.space, r.tab, r.i, true))}
        </div>
      )
    })
  }

  const empty = !st.spaces.length
  return (
    <aside className="side" style={{ width }}>
      <div className="sviews">
        <button className={view === 'projects' ? 'on' : ''} onClick={() => pickView('projects')}>PROJECTS</button>
        <button className={view === 'sessions' ? 'on' : ''} onClick={() => pickView('sessions')}>SESSIONS</button>
      </div>
      <div className="machine"><span>THIS COMPUTER</span><i /></div>
      <div className="slist">
        {!st.connected && <div className="sempty">{st.error ? `hc: ${st.error}` : 'connecting to hc…'}</div>}
        {st.connected && empty && <div className="sempty">No terminals yet</div>}
        {view === 'projects' ? projects() : sessions()}
        {st.connected && view === 'sessions' && !Object.values(st.terminals).some((t) => t.status && t.state === 'live') && (
          <div className="sempty">No agents</div>
        )}
      </div>
      <div className="sfoot">
        <button className="snew" onClick={() => setMenu(menu === 'new' ? null : 'new')}>+ New space</button>
        {menu === 'new' && <NewMenu title="New space" onClose={() => setMenu(null)} onPick={(k) => onCreate(k)} />}
      </div>
    </aside>
  )
}


import { useEffect, useState } from 'react'
import type { HcState, NewKind, Space, Tab } from '../shared/types'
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
  /** Folded to a narrow rail of program tags (Ctrl+Shift+B). */
  rail: boolean
  onRail: (rail: boolean) => void
}

type View = 'projects' | 'sessions'
const SECTIONS: { status: Status; label: string }[] = [
  { status: 'blocked', label: 'Needs you' },
  { status: 'done', label: 'Done' },
  { status: 'working', label: 'Working' },
  { status: 'idle', label: 'Idle' }
]
const setting = <T,>(k: string, d: T): T => (window.wb.settings.get(k) as T | null) ?? d

function Badge({ status, at, now }: { status: Status | null; at?: number | null; now: number }) {
  if (!status) return null
  if (status === 'idle') return <span className="badge idle">{since(at, now)}</span>
  return <span className={`badge ${status}`}>{STATUS_WORD[status]}</span>
}

const PinIcon = ({ on }: { on: boolean }) => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <path d="M10 1.5l4.5 4.5-2.5 1-2.8 2.8.6 3.6-1.3 1.1-3-3L2 15l-.5-.5 3.5-3.5-3-3 1.1-1.3 3.6.6L9 4.5z" />
  </svg>
)

export default function Sidebar({ st, sel, onSelect, onCreate, onPeek, width, rail, onRail }: Props) {
  const now = useNow()
  const [view, setView] = useState<View>(() => setting<View>('sidebar.view', 'projects'))
  const [menu, setMenu] = useState<string | null>(null) // space id, or 'new' for a new space
  const [idleOpen, setIdleOpen] = useState<boolean>(() => setting('sidebar.idleOpen', true))
  // Agents whose helpers are folded away; kept across restarts, as in Herdr.
  const [folded, setFolded] = useState<Set<string>>(() => new Set(setting<string[]>('sidebar.folded', [])))

  const pickView = (v: View) => { setView(v); window.wb.settings.set('sidebar.view', v) }
  useEffect(() => {
    const on = (e: Event) => pickView((e as CustomEvent<View>).detail)
    window.addEventListener('wb:sidebar', on)
    return () => window.removeEventListener('wb:sidebar', on)
  }, [])
  const toggleIdle = () => { setIdleOpen(!idleOpen); window.wb.settings.set('sidebar.idleOpen', !idleOpen) }
  const toggleFold = (addr: string) => {
    const next = new Set(folded)
    if (next.has(addr)) next.delete(addr); else next.add(addr)
    setFolded(next)
    window.wb.settings.set('sidebar.folded', [...next])
  }

  const isPinned = (tab: Tab) => tab.terminals.some((a) => st.terminals[a]?.labels?.['herdr.pinned'])
  const pin = (tab: Tab, on: boolean) => {
    const lead = leadOf(tab, st)
    if (lead) window.wb.hc.pin(lead.address, on)
  }
  const needsYou = (space: Space) => space.tabs.filter((t) => tabStatus(t, st) === 'blocked').length

  const tabRow = (space: Space, tab: Tab, index: number, withSpace = false) => {
    const lead = leadOf(tab, st)
    const status = tabStatus(tab, st)
    const on = sel.space === space.id && sel.tab === tab.id
    const kids = tab.terminals.flatMap((a) => helpers(a, st))
    const fold = lead && folded.has(lead.address)
    // A helper that needs you shows even when folded.
    const shownKids = fold ? kids.filter(({ t }) => statusOf(t) === 'blocked') : kids
    const pinned = isPinned(tab)
    const agent = programOf(lead).agent
    return (
      <div key={tab.id}>
        <div className={`row ${on ? 'on' : ''}`} onClick={() => onSelect(space.id, tab.id)}
          title={[`${lead?.address ?? ''} · ${lead?.foreground?.cwd ?? lead?.cwd ?? ''}`, lead?.status?.msg].filter(Boolean).join('\n')}>
          {kids.length > 0
            ? <button className="rfold" title={fold ? 'Show helpers' : 'Fold helpers'}
                onClick={(e) => { e.stopPropagation(); lead && toggleFold(lead.address) }}>{fold ? '▸' : '▾'}</button>
            : <span className="rfold" />}
          <Tag t={lead} status={status} />
          <span className="rname">{tabTitle(tab, index, st)}</span>
          {withSpace && <span className="rspace">{space.name}</span>}
          {fold && kids.length > 0 && <span className="rcount" title="folded helpers">+{kids.length}</span>}
          {!fold && tab.terminals.length > 1 && <span className="rcount">{tab.terminals.length}</span>}
          {agent && (
            <button className={`rpin ${pinned ? 'on' : ''}`} title={pinned ? 'Unpin' : 'Pin to the top'}
              onClick={(e) => { e.stopPropagation(); pin(tab, !pinned) }}><PinIcon on={pinned} /></button>
          )}
          <Badge status={status} at={lead?.status_ms} now={now} />
        </div>
        {shownKids.map(({ t, depth }) => (
          <div key={t.address} className="row sub" style={{ paddingLeft: 12 + depth * 16 }}
            onClick={() => onPeek(space.id, tab.id, t.address)} title={`${t.address} — peek`}>
            <span className="tree" />
            <Tag t={t} status={statusOf(t)} />
            <span className="rname">{t.name || programOf(t).label}</span>
            <Badge status={statusOf(t)} at={t.status_ms} now={now} />
          </div>
        ))}
      </div>
    )
  }

  // Pinned agents first, in both views (Herdr: "Pinned").
  const pinnedRows = st.spaces.flatMap((space) => space.tabs.map((tab, i) => ({ space, tab, i }))).filter((r) => isPinned(r.tab))
  const pinnedBlock = pinnedRows.length > 0 && (
    <div className="space">
      <div className="shead section"><span className="sname">Pinned</span><span className="scount">{pinnedRows.length}</span></div>
      {pinnedRows.map((r) => tabRow(r.space, r.tab, r.i, true))}
    </div>
  )

  const projects = () =>
    st.spaces.map((space) => {
      const status = spaceStatus(space, st)
      const n = needsYou(space)
      const tabs = space.tabs.map((tab, i) => ({ tab, i })).filter((x) => !isPinned(x.tab))
      return (
        <div key={space.id} className="space">
          <div className={`shead ${sel.space === space.id ? 'on' : ''}`}>
            <span className={`sdot ${status ?? ''}`} />
            <span className="sname" title={space.id}>{space.name}</span>
            {n > 0 && <span className="sneeds" title={`${n} need you`}>{n}</span>}
            {!space.loose && (
              <button className="sadd" title="New tab here" onClick={() => setMenu(menu === space.id ? null : space.id)}>+</button>
            )}
            {menu === space.id && (
              <NewMenu title="New tab" onClose={() => setMenu(null)} onPick={(k) => onCreate(k, space.id)} />
            )}
          </div>
          {tabs.map(({ tab, i }) => tabRow(space, tab, i))}
        </div>
      )
    })

  const sessions = () => {
    const rows = st.spaces.flatMap((space) =>
      space.tabs.map((tab, i) => ({ space, tab, i, status: tabStatus(tab, st) })).filter((r) => r.status && !isPinned(r.tab))
    )
    return SECTIONS.map(({ status, label }) => {
      const list = rows.filter((r) => r.status === status)
        .sort((a, b) => (leadOf(b.tab, st)?.status_ms ?? 0) - (leadOf(a.tab, st)?.status_ms ?? 0))
      if (!list.length) return null
      const fold = status === 'idle' && !idleOpen
      return (
        <div key={status} className="space">
          <div className={`shead section ${status}`} onClick={status === 'idle' ? toggleIdle : undefined}>
            <span className="sname">{label}</span>
            <span className="scount">{list.length}</span>
            {status === 'idle' && <span className="fold">{fold ? '▸' : '▾'}</span>}
          </div>
          {!fold && list.map((r) => tabRow(r.space, r.tab, r.i, true))}
        </div>
      )
    })
  }

  // The rail: one tag per tab, spaces divided by a line; the status rides on the tag.
  if (rail) {
    return (
      <aside className="side rail">
        <button className="rail-btn" title="Expand sidebar (Ctrl+Shift+B)" onClick={() => onRail(false)}>»</button>
        <div className="slist">
          {st.spaces.map((space) => (
            <div key={space.id} className="rail-space" title={space.name}>
              {space.tabs.map((tab, i) => {
                const on = sel.space === space.id && sel.tab === tab.id
                return (
                  <button key={tab.id} className={`rail-tab ${on ? 'on' : ''}`} onClick={() => onSelect(space.id, tab.id)}
                    title={`${space.name} · ${tabTitle(tab, i, st)}`}>
                    <Tag t={leadOf(tab, st)} status={tabStatus(tab, st)} />
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        <div className="sfoot">
          <button className="rail-btn" title="New space" onClick={() => setMenu(menu === 'new' ? null : 'new')}>+</button>
          {menu === 'new' && <NewMenu title="New space" onClose={() => setMenu(null)} onPick={(k) => onCreate(k)} />}
        </div>
      </aside>
    )
  }

  const empty = !st.spaces.length
  return (
    <aside className="side" style={{ width }}>
      <div className="sviews">
        <button className={view === 'projects' ? 'on' : ''} onClick={() => pickView('projects')}>PROJECTS</button>
        <button className={view === 'sessions' ? 'on' : ''} onClick={() => pickView('sessions')}>SESSIONS</button>
        <span className="spacer" />
        <button className="rail-btn" title="Fold to a rail (Ctrl+Shift+B)" onClick={() => onRail(true)}>«</button>
      </div>
      <div className="machine"><span>THIS COMPUTER</span><i /></div>
      <div className="slist">
        {!st.connected && <div className="sempty">{st.error ? `hc: ${st.error}` : 'connecting to hc…'}</div>}
        {st.connected && empty && <div className="sempty">No terminals yet</div>}
        {pinnedBlock}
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

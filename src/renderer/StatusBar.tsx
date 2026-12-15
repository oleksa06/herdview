import { useEffect, useState } from 'react'
import type { HcState, ProviderLimits } from '../shared/types'
import { agentCount, statusOf } from './model'
import { useNow } from './useHc'

/** "2ч27м", "6д10ч", "12м" until a reset. */
function left(resetsAt: number, nowS: number): string {
  const s = Math.max(0, resetsAt - nowS)
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}д${h}ч`
  if (h > 0) return `${h}ч${m}м`
  return `${m}м`
}

const COLOR = { claude: 'var(--claude)', codex: 'var(--codex)' }

/** Bottom bar like Herdr's: machine, agents, subscription limits, the palette hint. */
export default function StatusBar({ st }: { st: HcState }) {
  const [limits, setLimits] = useState<ProviderLimits[]>([])
  useEffect(() => {
    window.wb.limits.get().then(setLimits)
    return window.wb.limits.on(setLimits)
  }, [])
  const nowS = Math.floor(useNow(30000) / 1000)
  const working = Object.values(st.terminals).filter((t) => t.state === 'live' && statusOf(t) === 'working').length
  const needs = Object.values(st.terminals).filter((t) => t.state === 'live' && statusOf(t) === 'blocked').length

  return (
    <footer className="sbar">
      <span>ЭТОТ КОМПЬЮТЕР</span>
      <span>АГЕНТЫ <b className="sv">{st.connected ? agentCount(st) : '–'}</b>
        {working > 0 && <b className="sw"> · {working} работ.</b>}
        {needs > 0 && <b className="sn"> · {needs} ждут тебя</b>}
      </span>
      {limits.map((p) => (
        <span key={p.id} className="slim" title={`обновлено ${new Date(p.at * 1000).toLocaleTimeString()}`}>
          <b style={{ color: COLOR[p.id] }}>{p.name}</b>
          {p.windows.map((w) => {
            const pct = Math.max(0, Math.min(100, Math.round(w.used)))
            const fill = pct >= 90 ? '#E06C75' : pct >= 70 ? '#E5C062' : COLOR[p.id]
            return (
              <span key={w.label} className="swin">
                {w.label}
                <span className="meter"><span style={{ width: `${pct}%`, background: fill }} /></span>
                <b className="sv">{pct}%</b>
                {w.resetsAt && <span className="sreset">↻{left(w.resetsAt, nowS)}</span>}
              </span>
            )
          })}
        </span>
      ))}
      <div className="sgap" />
      <span>CTRL⇧P КОМАНДЫ</span>
    </footer>
  )
}

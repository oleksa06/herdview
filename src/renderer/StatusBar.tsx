import { useEffect, useState } from 'react'
import type { HcState, PiStats, ProviderLimits } from '../shared/types'
import { agentCount, programOf, statusOf } from './model'
import { useNow } from './useHc'

/** "2h27m", "6d10h", "12m" until a reset. */
function left(resetsAt: number, nowS: number): string {
  const s = Math.max(0, resetsAt - nowS)
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}d${h}h`
  if (h > 0) return `${h}h${m}m`
  return `${m}m`
}
const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n))
const COLOR = { claude: 'var(--claude)', codex: 'var(--codex)' }

function Meter({ pct, color }: { pct: number; color: string }) {
  const p = Math.max(0, Math.min(100, Math.round(pct)))
  const fill = p >= 90 ? 'var(--red)' : p >= 70 ? 'var(--yellow)' : color
  return <span className="meter"><span style={{ width: `${p}%`, background: fill }} /></span>
}

/**
 * Bottom bar like Herdr's. A provider shows only while one of its agents is open: Claude and
 * Codex with their subscription limits, pi with its model's speed and how full its context is.
 */
export default function StatusBar({ st }: { st: HcState }) {
  const [limits, setLimits] = useState<ProviderLimits[]>([])
  const [pi, setPi] = useState<PiStats[]>([])
  useEffect(() => {
    window.wb.limits.get().then(setLimits)
    return window.wb.limits.on(setLimits)
  }, [])
  const nowS = Math.floor(useNow(30000) / 1000)

  const live = Object.values(st.terminals).filter((t) => t.state === 'live')
  const open = new Set(live.map((t) => programOf(t).key))
  const pis = live.filter((t) => programOf(t).key === 'pi')
  const piKey = pis.map((t) => t.address).join(',')
  useEffect(() => {
    if (!pis.length) { setPi([]); return }
    let alive = true
    const load = () => window.wb.pi.stats(pis.map((t) => ({ address: t.address, cwd: t.foreground?.cwd || t.cwd, created_ms: t.created_ms, argv: t.foreground?.argv ?? t.argv })))
      .then((s) => alive && setPi(s)).catch(() => {})
    load()
    const id = setInterval(load, 1000)
    return () => { alive = false; clearInterval(id) }
  }, [piKey])

  const working = live.filter((t) => statusOf(t) === 'working').length
  const needs = live.filter((t) => statusOf(t) === 'blocked').length
  const shown = limits.filter((p) => (p.id === 'claude' ? open.has('claude-code') || open.has('claude') : open.has('codex')))
  // One pi in the bar: the one generating, else the one that wrote last.
  const p = pi.find((x) => x.live) ?? pi.find((x) => x.contextUsed != null) ?? pi.find((x) => x.model)

  return (
    <footer className="sbar">
      <span>THIS COMPUTER</span>
      <span>AGENTS <b className="sv">{st.connected ? agentCount(st) : '–'}</b>
        {working > 0 && <b className="sw"> · {working} working</b>}
        {needs > 0 && <b className="sn"> · {needs} need you</b>}
      </span>
      {shown.map((lp) => (
        <span key={lp.id} className="slim" title={`updated ${new Date(lp.at * 1000).toLocaleTimeString()}`}>
          <b style={{ color: COLOR[lp.id] }}>{lp.name}</b>
          {lp.windows.map((w) => (
            <span key={w.label} className="swin">
              {w.label}
              <Meter pct={w.used} color={COLOR[lp.id]} />
              <b className="sv">{Math.round(w.used)}%</b>
              {w.resetsAt && <span className="sreset">↻{left(w.resetsAt, nowS)}</span>}
            </span>
          ))}
        </span>
      ))}
      {pis.length > 0 && (
        <span className="slim" title={p?.model ?? 'pi'}>
          <b style={{ color: 'var(--pi)' }}>PI</b>
          {p?.tokensPerSecond != null && (
            <span className={`swin ${p.live ? 'live' : ''}`}>{p.tokensPerSecond.toFixed(1)} tok/s</span>
          )}
          {p?.contextUsed != null && p.contextWindow ? (
            <span className="swin">
              CTX
              <Meter pct={(p.contextUsed / p.contextWindow) * 100} color="var(--pi)" />
              <b className="sv">{k(p.contextUsed)}/{k(p.contextWindow)}</b>
            </span>
          ) : !p?.model && <span className="sreset">waiting for the first answer</span>}
        </span>
      )}
      <div className="sgap" />
      <span>CTRL⇧P COMMANDS</span>
    </footer>
  )
}

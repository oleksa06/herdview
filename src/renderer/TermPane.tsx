import { useEffect, useRef } from 'react'
import type { HcState } from '../shared/types'
import { fitNow, focus, mount } from './termPool'
import { programOf, statusOf, STATUS_WORD } from './model'

interface Props {
  st: HcState
  address: string
  focused: boolean
  onFocus: () => void
  canClose: boolean
  /** Shown as a peek: a button that only hides it. */
  onDismiss?: () => void
}

const shortPath = (p: string | undefined, home: string) => (p && home && p.startsWith(home) ? '~' + p.slice(home.length) : p ?? '')

/** One terminal on screen: a header like Herdr's and the live xterm below it. */
export default function TermPane({ st, address, focused, onFocus, canClose, onDismiss }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const t = st.terminals[address]
  const prog = programOf(t)
  const status = statusOf(t)

  useEffect(() => {
    const el = host.current!
    mount(address, el)
    const ro = new ResizeObserver(() => fitNow(address))
    ro.observe(el)
    return () => { ro.disconnect(); el.replaceChildren() }
  }, [address])

  useEffect(() => { if (focused) focus(address) }, [focused, address])

  const close = () => {
    if (prog.agent && !window.confirm(`Закрыть ${prog.label} (${address})? Терминал завершится.`)) return
    window.wb.hc.kill(address)
  }

  return (
    <div className={`pane ${focused ? 'focused' : ''}`} data-addr={address} onMouseDown={onFocus}>
      <div className="phead">
        <span className={`dot ${status === 'working' ? 'pulse' : ''}`} style={{ background: prog.agent ? prog.color : 'var(--line2)' }} />
        <span className="pprog">{onDismiss ? `суб-агент · ${t?.name || prog.label}` : prog.label}</span>
        {status && status !== 'idle' && <span className={`badge ${status}`}>{STATUS_WORD[status]}</span>}
        <span className="pcwd">{shortPath(t?.foreground?.cwd ?? t?.cwd, st.home)}</span>
        <span className="paddr">{address}</span>
        {!onDismiss && <button className="pbtn" title="Разделить вправо" onClick={() => window.wb.hc.split(address)}>⇥</button>}
        {canClose && <button className="pbtn" title="Закрыть терминал" onClick={close}>✕</button>}
        {onDismiss && <button className="pbtn pdismiss" title="Скрыть (агент продолжит работать)" onClick={onDismiss}>скрыть</button>}
      </div>
      <div className="pbody" ref={host} />
    </div>
  )
}

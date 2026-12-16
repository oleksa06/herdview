import { useEffect, useRef, useState } from 'react'
import type { AgentChoice, NewKind } from '../shared/types'
import { choiceLook } from './model'

/**
 * What to open in a new tab or space: a terminal, then whatever agents are installed right
 * now, the user's hc templates and own commands (asked of the main process on each open).
 */
export default function NewMenu({ title, onPick, onClose }: { title: string; onPick: (k: NewKind) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [choices, setChoices] = useState<AgentChoice[] | null>(null)
  useEffect(() => {
    let alive = true
    window.wb.hc.agents().then((c) => alive && setChoices(c)).catch(() => alive && setChoices([]))
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    setTimeout(() => document.addEventListener('mousedown', down))
    document.addEventListener('keydown', key)
    return () => { alive = false; document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [onClose])

  const item = (key: string, label: string, hint?: string) => {
    const look = choiceLook(key)
    return (
      <button key={key} className="menu-item" title={hint} onClick={() => { onPick(key); onClose() }}>
        <span className="tag agent" style={{ ['--c' as string]: look.color }}>{look.tag}</span>
        <span className="menu-label">{label}</span>
      </button>
    )
  }
  const group = (kind: AgentChoice['kind'], heading: string) => {
    const list = (choices ?? []).filter((c) => c.kind === kind)
    if (!list.length) return null
    return <>
      <div className="menu-title">{heading}</div>
      {list.map((c) => item(c.key, c.label, c.hint))}
    </>
  }

  return (
    <div className="menu" ref={ref}>
      <div className="menu-title">{title}</div>
      {item('shell', 'Terminal')}
      {choices === null && <div className="menu-note">looking for agents…</div>}
      {group('agent', 'Agents')}
      {group('template', 'hc templates')}
      {group('custom', 'Your commands')}
    </div>
  )
}

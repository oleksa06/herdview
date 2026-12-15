import { useEffect, useRef } from 'react'
import type { NewKind } from '../shared/types'

const ITEMS: { kind: NewKind; label: string; color: string }[] = [
  { kind: 'shell', label: 'Терминал', color: 'var(--mute)' },
  { kind: 'claude', label: 'Claude Code', color: 'var(--claude)' },
  { kind: 'codex', label: 'Codex', color: 'var(--codex)' },
  { kind: 'pi', label: 'pi', color: 'var(--pi)' }
]

/** What to open in a new tab or space. Closes on pick, Escape or a click outside. */
export default function NewMenu({ title, onPick, onClose }: { title: string; onPick: (k: NewKind) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    setTimeout(() => document.addEventListener('mousedown', down))
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [onClose])
  return (
    <div className="menu" ref={ref}>
      <div className="menu-title">{title}</div>
      {ITEMS.map((it) => (
        <button key={it.kind} className="menu-item" onClick={() => { onPick(it.kind); onClose() }}>
          <span className="dot" style={{ background: it.color }} />
          {it.label}
        </button>
      ))}
    </div>
  )
}

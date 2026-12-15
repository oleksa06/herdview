import { useEffect, useMemo, useRef, useState } from 'react'

export interface Command {
  id: string
  label: string
  /** Second line or right-hand hint (a key, a folder). */
  hint?: string | null
  group?: string
  run: () => void
}

/** Subsequence match, case-insensitive; a lower score is a better match. */
function score(text: string, q: string): number | null {
  if (!q) return 0
  const t = text.toLowerCase(), s = q.toLowerCase()
  const at = t.indexOf(s)
  if (at >= 0) return at
  let i = 0, gaps = 0, last = -1
  for (const ch of s) {
    const j = t.indexOf(ch, i)
    if (j < 0) return null
    if (last >= 0) gaps += j - last - 1
    last = j
    i = j + 1
  }
  return 100 + gaps
}

/** Ctrl+Shift+P: type to filter, ↑↓ to move, Enter to run, Esc to close. */
export default function Palette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const shown = useMemo(() => commands
    .map((c) => ({ c, s: score(`${c.label} ${c.group ?? ''} ${c.hint ?? ''}`, q.trim()) }))
    .filter((x) => x.s != null)
    .sort((a, b) => a.s! - b.s!)
    .slice(0, 200)
    .map((x) => x.c), [commands, q])

  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => setI(0), [q])
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [i])

  const run = (c: Command | undefined) => { if (!c) return; onClose(); setTimeout(c.run) }

  return (
    <div className="pal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="pal">
        <input ref={input} className="pal-in" placeholder="Run a command or go to a tab…" value={q} spellCheck={false}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(x + 1, shown.length - 1)) }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(x - 1, 0)) }
            else if (e.key === 'Enter') { e.preventDefault(); run(shown[i]) }
            else if (e.key === 'Escape') { e.preventDefault(); onClose() }
          }} />
        <div className="pal-list" ref={list}>
          {shown.map((c, n) => (
            <div key={c.id} data-i={n} className={`pal-item ${n === i ? 'on' : ''}`}
              onMouseMove={() => setI(n)} onClick={() => run(c)}>
              {c.group && <span className="pal-group">{c.group}</span>}
              <span className="pal-label">{c.label}</span>
              {c.hint && <span className="pal-hint">{c.hint}</span>}
            </div>
          ))}
          {!shown.length && <div className="pal-empty">No matches</div>}
        </div>
      </div>
    </div>
  )
}

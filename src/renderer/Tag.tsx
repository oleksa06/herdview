import type { HcTerminal } from '../shared/types'
import { programOf, type Status } from './model'

/** A program's letter in a small square (OpenCode style): C Claude, π pi, X Codex, $ shell. */
export default function Tag({ t, status }: { t: HcTerminal | undefined; status?: Status | null }) {
  const p = programOf(t)
  return (
    <span className={`tag ${p.agent ? 'agent' : ''} ${status ?? ''}`} style={{ ['--c' as string]: p.color }} title={p.label}>
      {p.tag}
    </span>
  )
}

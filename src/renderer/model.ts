import type { HcState, HcTerminal, Space, Tab } from '../shared/types'

export type Status = 'blocked' | 'done' | 'working' | 'idle'
export const RANK: Record<Status, number> = { blocked: 4, done: 3, working: 2, idle: 1 }
export const STATUS_WORD: Record<Status, string> = { blocked: 'needs you', done: 'done', working: 'working', idle: '' }

export interface Program { key: string; label: string; color: string; agent: boolean; tag: string }

const PROGRAMS: Record<string, Omit<Program, 'key'>> = {
  'claude-code': { label: 'Claude Code', color: 'var(--claude)', agent: true, tag: 'C' },
  claude: { label: 'Claude Code', color: 'var(--claude)', agent: true, tag: 'C' },
  pi: { label: 'pi', color: 'var(--pi)', agent: true, tag: 'π' },
  codex: { label: 'Codex', color: 'var(--codex)', agent: true, tag: 'X' },
  opencode: { label: 'OpenCode', color: '#B9A6FF', agent: true, tag: 'O' },
  gemini: { label: 'Gemini', color: '#8EA6F2', agent: true, tag: 'G' },
  agy: { label: 'Antigravity', color: '#6FA8FF', agent: true, tag: 'A' },
  'cursor-agent': { label: 'Cursor', color: '#E8E8E8', agent: true, tag: 'Cu' },
  copilot: { label: 'Copilot', color: '#C9A2FF', agent: true, tag: 'Co' },
  amp: { label: 'Amp', color: '#F2A65A', agent: true, tag: 'Am' },
  qwen: { label: 'Qwen Code', color: '#8F7BFF', agent: true, tag: 'Q' },
  aider: { label: 'Aider', color: '#7FCB8A', agent: true, tag: 'Ai' },
  goose: { label: 'goose', color: '#E8E8E8', agent: true, tag: 'Go' },
  crush: { label: 'Crush', color: '#F27CB4', agent: true, tag: 'Cr' },
  droid: { label: 'Droid', color: '#F2A65A', agent: true, tag: 'D' },
  grok: { label: 'Grok', color: '#E8E8E8', agent: true, tag: 'Gk' },
  kimi: { label: 'Kimi', color: '#7AB8FF', agent: true, tag: 'K' },
  'kiro-cli': { label: 'Kiro', color: '#9A7BFF', agent: true, tag: 'Ki' },
  qodercli: { label: 'Qoder', color: '#5CC8BE', agent: true, tag: 'Qo' },
  hermes: { label: 'Hermes', color: '#E5C062', agent: true, tag: 'H' },
  omp: { label: 'oh-my-pi', color: '#5CC8BE', agent: true, tag: 'ω' }
}

/** How a "+" menu entry looks: the program it starts (keys from main/agents.ts). */
const KEY_BIN: Record<string, string> = { claude: 'claude', codex: 'codex', pi: 'pi', opencode: 'opencode', gemini: 'gemini', antigravity: 'agy', cursor: 'cursor-agent', copilot: 'copilot', amp: 'amp', qwen: 'qwen', aider: 'aider', goose: 'goose', crush: 'crush', droid: 'droid', grok: 'grok', kimi: 'kimi', kiro: 'kiro-cli', qoder: 'qodercli', hermes: 'hermes', omp: 'omp' }
export function choiceLook(key: string): { color: string; tag: string } {
  const p = PROGRAMS[KEY_BIN[key] ?? '']
  if (p) return { color: p.color, tag: p.tag }
  if (key === 'shell') return { color: 'var(--mute)', tag: '$' }
  return { color: 'var(--mute)', tag: key.startsWith('template:') ? 'T' : '›' }
}
const SHELLS = new Set(['fish', 'bash', 'zsh', 'sh', 'nu', 'dash', 'shell'])

/** What runs in it: the agent that reports a status, else the foreground program. */
export function programOf(t: HcTerminal | undefined): Program {
  const key = t?.status?.app || t?.foreground?.name || t?.argv?.[0]?.split('/').pop() || 'shell'
  const known = PROGRAMS[key]
  if (known) return { key, ...known }
  return { key, label: key, color: 'var(--mute)', agent: !!t?.status, tag: SHELLS.has(key) ? '$' : key[0]?.toUpperCase() ?? '?' }
}

/** Herdr's words: blocked > done (finished while not looked at) > working > idle. */
export function statusOf(t: HcTerminal | undefined): Status | null {
  if (!t?.status?.state) return null
  const s = t.status.state
  if (s === 'blocked' || s === 'error') return 'blocked'
  if (s === 'working') return 'working'
  // "done" (from the core or by turn count) is news only until someone looked: herdr.seen = turn.
  const seen = Number(t.labels?.['herdr.seen'] ?? 0)
  return t.turn > seen ? 'done' : 'idle'
}

export function urgent(list: (Status | null)[]): Status | null {
  let best: Status | null = null
  for (const s of list) if (s && (!best || RANK[s] > RANK[best])) best = s
  return best
}

/** The terminal that speaks for a tab: its first agent, else its first terminal. */
export function leadOf(tab: Tab, st: HcState): HcTerminal | undefined {
  const ts = tab.terminals.map((a) => st.terminals[a]).filter(Boolean)
  return ts.find((t) => t.status) ?? ts[0]
}

/** Drops a leading status glyph or spinner from a title ("✦  Working", "⠋ Thinking"). */
const clean = (s: string) => s.replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}~/]+/u, '').trim()

/** Like Herdr: an unnamed tab shows its program's title when that tells something, else its place. */
export function tabTitle(tab: Tab, index: number, st: HcState): string {
  if (tab.name) return tab.name
  const t = leadOf(tab, st)
  const live = clean(t?.title ?? '')
  const prog = programOf(t)
  const path = /^[~/]/.test(live)
  if (live && !path && live !== t?.address && live.toLowerCase() !== prog.key && !live.includes('@')) return live
  return t?.name || (prog.agent ? prog.label : String(index + 1))
}

/** Live helpers an agent started (hc run), depth first, with their depth. */
export function helpers(addr: string, st: HcState, depth = 1): { t: HcTerminal; depth: number }[] {
  return Object.values(st.terminals)
    .filter((k) => k.parent === addr && k.state === 'live')
    .sort((a, b) => a.created_ms - b.created_ms)
    .flatMap((k) => [{ t: k, depth }, ...helpers(k.address, st, depth + 1)])
}

/** A tab's status: its most urgent agent, helpers included (parents take their place). */
export function tabStatus(tab: Tab, st: HcState): Status | null {
  return urgent(tab.terminals.flatMap((a) => [statusOf(st.terminals[a]), ...helpers(a, st).map((h) => statusOf(h.t))]))
}

export function spaceStatus(space: Space, st: HcState): Status | null {
  return urgent(space.tabs.map((t) => tabStatus(t, st)))
}

export function since(ms: number | null | undefined, now: number): string {
  if (!ms) return ''
  const m = Math.floor((now - ms) / 60000)
  if (m < 1) return '<1m'
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`
}

export function agentCount(st: HcState): number {
  return Object.values(st.terminals).filter((t) => t.state === 'live' && (t.status || programOf(t).agent)).length
}

/** An agent is working in a browser tab: it acted there just now, or it's mid-turn and did recently. */
export function tabAgent(agent: { terminal: string | null; at: number } | null, st: HcState, now: number):
  { label: string; color: string; terminal: string | null } | null {
  if (!agent) return null
  const t = agent.terminal ? st.terminals[agent.terminal] : undefined
  const age = now - agent.at
  const status = statusOf(t)
  // An agent that reports its state works in the tab only while it is working (a stopped
  // Claude can't be clicking); one that doesn't: right after it acted.
  if (status ? !(status === 'working' && age < 180_000) : !(age < 20_000)) return null
  const p = t ? programOf(t) : null
  return { label: p?.agent ? p.label : 'An agent', color: p?.agent ? p.color : 'var(--claude)', terminal: agent.terminal }
}

/** Where a terminal lives: its own tab, or the tab of the agent that started it. */
export function placeOf(addr: string, st: HcState): { space: string; tab: string; helper: boolean } | null {
  let a: string | null = addr
  for (let i = 0; a && i < 10; i++) {
    for (const s of st.spaces) for (const t of s.tabs) if (t.terminals.includes(a)) return { space: s.id, tab: t.id, helper: a !== addr }
    a = st.terminals[a]?.parent ?? null
  }
  return null
}

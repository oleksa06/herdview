// Data shared by main and renderer.

/** A terminal as herdr-core reports it (only the fields we use). */
export interface HcTerminal {
  address: string
  argv: string[]
  cwd: string
  state: 'live' | 'finished' | string
  /** msg: what the agent says it's doing or asking ("answer: Which colour…?"). */
  status: { app?: string; state?: string; msg?: string; kind?: string } | null
  status_ms: number | null
  created_ms: number
  foreground?: { name?: string; cwd?: string; argv?: string[] } | null
  labels: Record<string, string>
  parent: string | null
  name: string | null
  title: string
  turn: number
}

/** A tab's split tree: `row` puts children side by side, `column` stacks them. */
export type LayoutNode =
  | { kind: 'term'; address: string; weight: number }
  | { kind: 'split'; dir: 'row' | 'column'; weight: number; children: LayoutNode[] }

/** One tab of a space, as Herdr lays it out. */
export interface Tab {
  id: string
  name: string
  /** Terminal addresses in layout order (live only). */
  terminals: string[]
  layout: LayoutNode | null
}

export interface Space {
  id: string
  name: string
  named: boolean
  machine: string | null
  tabs: Tab[]
  /** Not in Herdr's layout: terminals without Herdr labels. */
  loose?: boolean
}

export interface HcState {
  connected: boolean
  error: string | null
  home: string
  spaces: Space[]
  terminals: Record<string, HcTerminal>
}

/** What to start in a new tab: 'shell', a known agent's key, 'template:<name>' or 'custom:<n>'. */
export type NewKind = string

/** An entry of the "+" menu. */
export interface AgentChoice { key: string; label: string; kind: 'agent' | 'template' | 'custom'; hint?: string }

/** The browser panel's tabs, from the main process. */
export interface BrowserTab {
  id: number
  url: string
  title: string
  favicon: string | null
  loading: boolean
  canBack: boolean
  canForward: boolean
  agent: { terminal: string | null; at: number } | null
  /** A check only a person can pass is on this page (its service: "Cloudflare", "reCAPTCHA"…). */
  human: string | null
}
export interface Download { id: string; name: string; path: string; received: number; total: number; state: string }
export interface BrowserState { tabs: BrowserTab[]; active: number | null; downloads: Download[] }

export interface FileEntry { name: string; dir: boolean }
export type FileMark = 'A' | 'M' | 'D' | 'U'
export interface RepoStatus { root: string | null; branch: string | null; marks: Record<string, FileMark> }
export interface TextFile { text: string | null; error: string | null; truncated: boolean }
export interface ChangedFile { path: string; status: FileMark; fresh: boolean; add: number; del: number; binary: boolean }
export interface Changes { root: string | null; branch: string | null; hasHead: boolean; files: ChangedFile[]; limited: boolean; error: string | null }
export interface LimitWindow { label: string; used: number; resetsAt: number | null }
export interface ProviderLimits { id: 'claude' | 'codex'; name: string; at: number; windows: LimitWindow[] }
export interface PiStats { address: string; model: string | null; contextUsed: number | null; contextWindow: number | null; tokensPerSecond: number | null; live: boolean }

/** App settings (Settings window). Defaults come from the system: kitty, GTK, /etc/passwd. */
export interface Prefs {
  uiScale: number
  uiFont: string
  monoFont: string
  termFont: string
  /** Points, like kitty's font_size: the same size as there, whatever the UI scale. */
  termSize: number
  termLineHeight: number
  termWeight: 'normal' | '500' | '600'
  termRenderer: 'dom' | 'webgl'
  cursorStyle: 'block' | 'bar' | 'underline'
  cursorBlink: boolean
  shell: string
  searchEngine: 'google' | 'duckduckgo' | 'bing' | 'kagi' | 'startpage'
  agentBanner: boolean
  confirmCloseAgents: boolean
  /** When an agent is done or needs you: a sound, a toast here, a desktop notification. */
  notifyDone: boolean
  notifyBlocked: boolean
  notifySound: boolean
  notifyVolume: number
  notifyDesktop: boolean
  /** Extra entries for the "+" menu: a name and a shell command (e.g. an agent not in the list). */
  customAgents: { label: string; command: string }[]
  /** Draw an agent's mouse over the page it works in. */
  agentCursor: boolean
  /** Block ads and trackers in the browser (Ghostery's engine). */
  adblock: boolean
  /** Sites where ads aren't blocked (domains; subdomains included). */
  adblockAllow: string[]
}

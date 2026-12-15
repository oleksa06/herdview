// Data shared by main and renderer.

/** A terminal as herdr-core reports it (only the fields we use). */
export interface HcTerminal {
  address: string
  argv: string[]
  cwd: string
  state: 'live' | 'finished' | string
  status: { app?: string; state?: string } | null
  status_ms: number | null
  created_ms: number
  foreground?: { name?: string; cwd?: string; argv?: string[] } | null
  labels: Record<string, string>
  parent: string | null
  name: string | null
  title: string
  turn: number
}

/** One tab of a space, as Herdr lays it out. */
export interface Tab {
  id: string
  name: string
  /** Terminal addresses in layout order (live only). */
  terminals: string[]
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

export type NewKind = 'shell' | 'claude' | 'codex' | 'pi'

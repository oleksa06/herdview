import { contextBridge, ipcRenderer, webFrame } from 'electron'
import type { AgentChoice, BrowserState, Changes, PiStats, Prefs, ProviderLimits, FileEntry, HcState, NewKind, RepoStatus, TextFile } from '../shared/types'

// Narrow API surface for the renderer; grows with each step.
const api = {
  platform: process.platform,
  zoom: {
    get: (): number => webFrame.getZoomFactor(),
    set: (f: number): void => webFrame.setZoomFactor(f)
  },
  settings: {
    get: (key: string): unknown => ipcRenderer.sendSync('settings:get', key),
    set: (key: string, value: unknown): Promise<void> => ipcRenderer.invoke('settings:set', key, value)
  },
  hc: {
    state: (): Promise<HcState> => ipcRenderer.invoke('hc:state'),
    onState: (cb: (st: HcState) => void): (() => void) => {
      const h = (_e: unknown, st: HcState) => cb(st)
      ipcRenderer.on('hc:state', h)
      return () => ipcRenderer.off('hc:state', h)
    },
    create: (kind: NewKind, space?: string): Promise<string> => ipcRenderer.invoke('hc:create', kind, space),
    seen: (addr: string): Promise<void> => ipcRenderer.invoke('hc:seen', addr),
    kill: (addr: string): Promise<void> => ipcRenderer.invoke('hc:kill', addr),
    split: (addr: string): Promise<string> => ipcRenderer.invoke('hc:split', addr),
    pin: (addr: string, pinned: boolean): Promise<void> => ipcRenderer.invoke('hc:pin', addr, pinned),
    /** What the "+" menu offers: installed agents, hc templates, the user's own commands. */
    agents: (): Promise<AgentChoice[]> => ipcRenderer.invoke('agents:list')
  },
  win: {
    focus: (): void => ipcRenderer.send('win:focus')
  },
  browser: {
    state: (): Promise<BrowserState> => ipcRenderer.invoke('tabs:state'),
    onState: (cb: (st: BrowserState) => void): (() => void) => {
      const h = (_e: unknown, st: BrowserState) => cb(st)
      ipcRenderer.on('tabs:state', h)
      return () => ipcRenderer.off('tabs:state', h)
    },
    onCommand: (cb: (cmd: string) => void): (() => void) => {
      const h = (_e: unknown, cmd: string) => cb(cmd)
      ipcRenderer.on('tabs:command', h)
      return () => ipcRenderer.off('tabs:command', h)
    },
    create: (url?: string): Promise<number> => ipcRenderer.invoke('tabs:create', url),
    select: (id: number): Promise<void> => ipcRenderer.invoke('tabs:select', id),
    close: (id: number): Promise<void> => ipcRenderer.invoke('tabs:close', id),
    dismissHuman: (id: number): Promise<void> => ipcRenderer.invoke('tabs:dismiss-human', id),
    onNeedsHuman: (cb: (e: { id: number; service: string; terminal: string | null }) => void): (() => void) => {
      const h = (_e: unknown, ev: { id: number; service: string; terminal: string | null }) => cb(ev)
      ipcRenderer.on('tabs:needs-human', h)
      return () => ipcRenderer.off('tabs:needs-human', h)
    },
    navigate: (id: number, action: string): Promise<void> => ipcRenderer.invoke('tabs:navigate', id, action),
    bounds: (b: { x: number; y: number; width: number; height: number; radius?: number } | null): void => ipcRenderer.send('tabs:bounds', b),
    focusPage: (): Promise<void> => ipcRenderer.invoke('tabs:focus-page'),
    snapshot: (): Promise<string | null> => ipcRenderer.invoke('tabs:snapshot'),
    /** Open a URL in a new tab of the shared browser and show the panel. */
    open: (url: string): Promise<void> => ipcRenderer.invoke('browser:open', url)
  },
  git: {
    changes: (cwd: string): Promise<Changes> => ipcRenderer.invoke('git:changes', cwd),
    diff: (root: string, path: string, fresh: boolean, hasHead: boolean): Promise<string[]> => ipcRenderer.invoke('git:diff', root, path, fresh, hasHead),
    commit: (root: string, message: string): Promise<{ ok: boolean; output: string }> => ipcRenderer.invoke('git:commit', root, message)
  },
  files: {
    list: (dir: string): Promise<{ entries: FileEntry[]; more: boolean }> => ipcRenderer.invoke('files:list', dir),
    status: (cwd: string): Promise<RepoStatus> => ipcRenderer.invoke('files:status', cwd),
    read: (path: string): Promise<TextFile> => ipcRenderer.invoke('files:read', path),
    watch: (dirs: string[]): void => ipcRenderer.send('files:watch', dirs),
    onChanged: (cb: (dirs: string[]) => void): (() => void) => {
      const h = (_e: unknown, dirs: string[]) => cb(dirs)
      ipcRenderer.on('files:changed', h)
      return () => ipcRenderer.off('files:changed', h)
    }
  },
  prefs: {
    get: (): Prefs => ipcRenderer.sendSync('prefs:get'),
    set: (patch: Partial<Prefs>): Promise<Prefs> => ipcRenderer.invoke('prefs:set', patch),
    reset: (): Promise<Prefs> => ipcRenderer.invoke('prefs:reset'),
    defaults: (): Promise<Prefs> => ipcRenderer.invoke('prefs:defaults'),
    fonts: (): Promise<{ all: string[]; mono: string[] }> => ipcRenderer.invoke('fonts:list'),
    on: (cb: (p: Prefs) => void): (() => void) => {
      const h = (_e: unknown, p: Prefs) => cb(p)
      ipcRenderer.on('prefs', h)
      return () => ipcRenderer.off('prefs', h)
    }
  },
  pi: {
    stats: (terminals: { address: string; cwd: string; created_ms: number; argv?: string[] }[]): Promise<PiStats[]> => ipcRenderer.invoke('pi:stats', terminals)
  },
  limits: {
    get: (): Promise<ProviderLimits[]> => ipcRenderer.invoke('limits:get'),
    on: (cb: (l: ProviderLimits[]) => void): (() => void) => {
      const h = (_e: unknown, l: ProviderLimits[]) => cb(l)
      ipcRenderer.on('limits', h)
      return () => ipcRenderer.off('limits', h)
    }
  },
  pty: {
    open: (addr: string, cols: number, rows: number): Promise<void> => ipcRenderer.invoke('pty:open', addr, cols, rows),
    write: (addr: string, data: string): void => ipcRenderer.send('pty:write', addr, data),
    resize: (addr: string, cols: number, rows: number): void => ipcRenderer.send('pty:resize', addr, cols, rows),
    close: (addr: string): Promise<void> => ipcRenderer.invoke('pty:close', addr),
    onData: (cb: (addr: string, data: string) => void): (() => void) => {
      const h = (_e: unknown, a: string, d: string) => cb(a, d)
      ipcRenderer.on('pty:data', h)
      return () => ipcRenderer.off('pty:data', h)
    },
    onExit: (cb: (addr: string, code: number) => void): (() => void) => {
      const h = (_e: unknown, a: string, c: number) => cb(a, c)
      ipcRenderer.on('pty:exit', h)
      return () => ipcRenderer.off('pty:exit', h)
    }
  }
}
contextBridge.exposeInMainWorld('wb', api)
export type WbApi = typeof api

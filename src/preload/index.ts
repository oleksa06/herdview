import { contextBridge, ipcRenderer } from 'electron'
import type { HcState, NewKind } from '../shared/types'

// Narrow API surface for the renderer; grows with each step.
const api = {
  platform: process.platform,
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
    split: (addr: string): Promise<string> => ipcRenderer.invoke('hc:split', addr)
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

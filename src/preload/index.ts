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
    seen: (addr: string): Promise<void> => ipcRenderer.invoke('hc:seen', addr)
  }
}
contextBridge.exposeInMainWorld('wb', api)
export type WbApi = typeof api

import { contextBridge, ipcRenderer } from 'electron'

// Narrow API surface for the renderer; grows with each step.
const api = {
  platform: process.platform,
  settings: {
    get: (key: string): unknown => ipcRenderer.sendSync('settings:get', key),
    set: (key: string, value: unknown): Promise<void> => ipcRenderer.invoke('settings:set', key, value)
  }
}
contextBridge.exposeInMainWorld('wb', api)
export type WbApi = typeof api

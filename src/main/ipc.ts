import { BrowserWindow, ipcMain } from 'electron'
import { HcClient } from './hc'
import type { NewKind } from '../shared/types'

export function registerHc(hc: HcClient): void {
  hc.on('state', (st) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('hc:state', st)
  })
  ipcMain.handle('hc:state', () => hc.state())
  ipcMain.handle('hc:create', (_e, kind: NewKind, space?: string) => {
    console.log('[wb] create', kind, space ?? '(new space)')
    return hc.create(kind, space)
  })
  ipcMain.handle('hc:seen', (_e, addr: string) => hc.seen(addr))
  ipcMain.handle('hc:split', (_e, addr: string) => {
    console.log('[wb] split', addr)
    return hc.split(addr)
  })
  ipcMain.handle('hc:kill', (_e, addr: string) => hc.kill(addr))
}

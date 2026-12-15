import { BrowserWindow, ipcMain } from 'electron'
import { HcClient } from './hc'
import type { NewKind } from '../shared/types'

export function registerHc(hc: HcClient): void {
  hc.on('state', (st) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('hc:state', st)
  })
  ipcMain.handle('hc:state', () => hc.state())
  ipcMain.handle('hc:create', (_e, kind: NewKind, space?: string) => hc.create(kind, space))
  ipcMain.handle('hc:seen', (_e, addr: string) => hc.seen(addr))
}

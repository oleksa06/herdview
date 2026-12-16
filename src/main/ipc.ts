import { BrowserWindow, ipcMain } from 'electron'
import { HcClient } from './hc'
import type { NewKind } from '../shared/types'
import { agentChoices } from './agents'

export function registerHc(hc: HcClient): void {
  hc.on('state', (st) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('hc:state', st)
  })
  ipcMain.handle('hc:state', () => hc.state())
  ipcMain.handle('agents:list', () => agentChoices())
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
  ipcMain.handle('hc:pin', (_e, addr: string, pinned: boolean) => hc.pin(addr, pinned))
  // A desktop notification was clicked: bring the window forward.
  ipcMain.on('win:focus', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) { if (w.isMinimized()) w.restore(); w.show(); w.focus() } })
}

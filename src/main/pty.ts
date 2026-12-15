import { BrowserWindow, ipcMain } from 'electron'
import * as pty from 'node-pty'

/**
 * One `hc attach <t>` per shown terminal, run in a pseudo-terminal: the core does the
 * protocol, we only pass bytes and sizes between it and xterm.js in the window.
 */
interface Session { proc: pty.IPty; buf: string; timer: NodeJS.Timeout | null }
const sessions = new Map<string, Session>()

function send(channel: string, ...args: unknown[]): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, ...args)
}

function open(address: string, cols: number, rows: number, history: number): void {
  const old = sessions.get(address)
  if (old) { old.proc.resize(cols, rows); return }
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>
  delete env.HC_TERMINAL_ID // we are a viewer, not a terminal inside the core
  const proc = pty.spawn('hc', ['attach', '--history', String(history), address], {
    name: 'xterm-256color', cols, rows, cwd: process.env.HOME, env
  })
  const s: Session = { proc, buf: '', timer: null }
  sessions.set(address, s)
  // Coalesce output into a few messages per frame; agents print in bursts.
  proc.onData((d) => {
    s.buf += d
    s.timer ??= setTimeout(() => {
      s.timer = null
      const out = s.buf
      s.buf = ''
      send('pty:data', address, out)
    }, 4)
  })
  proc.onExit(({ exitCode }) => {
    if (sessions.get(address) !== s) return
    if (s.timer) { clearTimeout(s.timer); send('pty:data', address, s.buf) }
    sessions.delete(address)
    send('pty:exit', address, exitCode)
  })
}

function close(address: string): void {
  const s = sessions.get(address)
  if (!s) return
  sessions.delete(address)
  s.proc.kill() // ends only the viewer: the core terminal keeps running
}

export function registerPty(): void {
  ipcMain.handle('pty:open', (_e, address: string, cols: number, rows: number, history = 5000) => open(address, cols, rows, history))
  ipcMain.on('pty:write', (_e, address: string, data: string) => sessions.get(address)?.proc.write(data))
  ipcMain.on('pty:resize', (_e, address: string, cols: number, rows: number) => {
    if (cols > 0 && rows > 0) sessions.get(address)?.proc.resize(cols, rows)
  })
  ipcMain.handle('pty:close', (_e, address: string) => close(address))
}

export function closeAllPty(): void {
  for (const a of [...sessions.keys()]) close(a)
}

import { BrowserWindow, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { getSetting, setSetting } from './settings'
import type { Prefs } from '../shared/types'

/** Defaults come from the user's system: kitty's terminal font, GTK's UI font, the login shell. */
function systemDefaults(): Prefs {
  let termFont = 'JetBrains Mono', termSize = 13
  try {
    const kitty = readFileSync(join(homedir(), '.config/kitty/kitty.conf'), 'utf8')
    termFont = /^\s*font_family\s+(.+?)\s*$/m.exec(kitty)?.[1] ?? termFont
    termSize = Number(/^\s*font_size\s+([\d.]+)/m.exec(kitty)?.[1] ?? termSize)
  } catch { /* no kitty */ }
  let uiFont = 'SF Pro Text'
  try {
    const gtk = readFileSync(join(homedir(), '.config/gtk-3.0/settings.ini'), 'utf8')
    uiFont = /^gtk-font-name\s*=\s*(.+?),?\s+[\d.]+\s*$/m.exec(gtk)?.[1] ?? uiFont
  } catch { /* no gtk settings */ }
  let shell = '/bin/sh'
  try { shell = userInfo().shell || shell } catch { /* keep sh */ }
  return {
    uiScale: 1.15, // 27" 2560×1440 (≈109 dpi) at niri scale 1: UI text ≈ 15 px
    uiFont,
    monoFont: termFont,
    termFont,
    termSize,
    termLineHeight: 1, // as in kitty: rows of Braille dots and blocks meet without gaps
    termWeight: 'normal',
    termRenderer: 'webgl', // draws block and box characters itself: logos and frames without seams
    cursorStyle: 'block',
    cursorBlink: true,
    shell,
    searchEngine: 'google',
    agentBanner: true,
    confirmCloseAgents: true,
    notifyDone: true,
    notifyBlocked: true,
    notifySound: true,
    notifyVolume: 0.7,
    notifyDesktop: true,
    customAgents: [],
    agentCursor: true,
    adblock: true,
    adblockAllow: []
  }
}

let defaults: Prefs | null = null
export function prefs(): Prefs {
  defaults ??= systemDefaults()
  const saved = (getSetting('prefs') as Partial<Prefs> | null) ?? {}
  // The old zoom setting becomes the scale.
  const zoom = getSetting('zoom') as number | null
  return { ...defaults, ...(zoom && saved.uiScale == null ? { uiScale: zoom } : {}), ...saved }
}

function fonts(mono: boolean): Promise<string[]> {
  return new Promise((resolve) => execFile('fc-list', [mono ? ':spacing=mono' : ':', 'family'], (err, out) => {
    if (err) return resolve([])
    const set = new Set<string>()
    for (const line of out.split('\n')) { const f = line.split(',')[0].trim(); if (f && !f.startsWith('.')) set.add(f) }
    resolve([...set].sort((a, b) => a.localeCompare(b)))
  }))
}

/** Called with the new prefs whenever Settings change them (in main). */
const listeners: ((p: Prefs) => void)[] = []
export function onPrefs(cb: (p: Prefs) => void): void { listeners.push(cb) }

export function registerPrefs(): void {
  ipcMain.on('prefs:get', (e) => { e.returnValue = prefs() })
  ipcMain.handle('prefs:defaults', () => (defaults ??= systemDefaults()))
  ipcMain.handle('prefs:set', (_e, patch: Partial<Prefs>) => {
    const next = { ...((getSetting('prefs') as Partial<Prefs> | null) ?? {}), ...patch }
    setSetting('prefs', next)
    const all = prefs()
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('prefs', all)
    for (const cb of listeners) cb(all)
    return all
  })
  ipcMain.handle('prefs:reset', () => {
    setSetting('prefs', {})
    setSetting('zoom', null)
    const all = prefs()
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('prefs', all)
    for (const cb of listeners) cb(all)
    return all
  })
  ipcMain.handle('fonts:list', async () => ({ all: await fonts(false), mono: await fonts(true) }))
}

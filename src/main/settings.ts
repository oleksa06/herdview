import { app, ipcMain } from 'electron'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Small UI state (open panel, later layout) in userData/settings.json, written at once.
const file = () => join(app.getPath('userData'), 'settings.json')
let cache: Record<string, unknown> | null = null

function load(): Record<string, unknown> {
  if (cache) return cache
  try { cache = JSON.parse(readFileSync(file(), 'utf8')) } catch { cache = {} }
  return cache!
}

export function registerSettings(): void {
  ipcMain.on('settings:get', (e, key: string) => { e.returnValue = load()[key] ?? null })
  ipcMain.handle('settings:set', (_e, key: string, value: unknown) => {
    const all = load()
    all[key] = value
    const tmp = file() + '.tmp'
    writeFileSync(tmp, JSON.stringify(all, null, 2))
    renameSync(tmp, file())
  })
}

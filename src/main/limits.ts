import { BrowserWindow, ipcMain } from 'electron'
import { open, readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** Subscription limits for the status bar, read the way Herdr's limits mod does. */
export interface LimitWindow { label: string; used: number; resetsAt: number | null }
export interface ProviderLimits { id: 'claude' | 'codex'; name: string; at: number; windows: LimitWindow[] }

const HOME = homedir()

/** "5Ч", "7Д", "30Д" from a window's length. */
function labelFor(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440}Д`
  if (minutes % 60 === 0) return `${minutes / 60}Ч`
  return `${minutes}М`
}

function win(label: string, used: number | undefined, resetsAt: number | undefined, now: number): LimitWindow | null {
  if (used == null) return null
  // A window whose reset has passed starts over: nothing used yet.
  if (resetsAt && resetsAt < now) return { label, used: 0, resetsAt: null }
  return { label, used, resetsAt: resetsAt ?? null }
}

/** Claude Code's status line writes ~/.cache/herdr-limits/claude.json once a minute. */
async function claude(now: number): Promise<ProviderLimits | null> {
  const j = JSON.parse(await readFile(join(HOME, '.cache/herdr-limits/claude.json'), 'utf8'))
  const rl = j.rate_limits ?? {}
  const windows = [
    win('5Ч', rl.five_hour?.used_percentage, rl.five_hour?.resets_at, now),
    win('7Д', rl.seven_day?.used_percentage, rl.seven_day?.resets_at, now)
  ].filter((w): w is LimitWindow => !!w)
  return windows.length ? { id: 'claude', name: 'CLAUDE', at: j.at ?? 0, windows } : null
}

/** The newest Codex session log (~/.codex/sessions/YYYY/MM/DD/*.jsonl), its last rate_limits. */
async function newestCodexLog(): Promise<string | null> {
  let dir = join(HOME, '.codex/sessions')
  for (let depth = 0; depth < 3; depth++) {
    const subs = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse()
    if (!subs.length) return null
    dir = join(dir, subs[0])
  }
  const files = (await readdir(dir)).filter((f) => f.endsWith('.jsonl'))
  let best: string | null = null, bestM = 0
  for (const f of files) {
    const m = (await stat(join(dir, f))).mtimeMs
    if (m > bestM) { bestM = m; best = join(dir, f) }
  }
  return best
}

function findRateLimits(o: any): any {
  if (!o || typeof o !== 'object') return null
  if (o.rate_limits && typeof o.rate_limits === 'object') return o.rate_limits
  for (const v of Object.values(o)) { const r = findRateLimits(v); if (r) return r }
  return null
}

async function codex(now: number): Promise<ProviderLimits | null> {
  const file = await newestCodexLog()
  if (!file) return null
  const fh = await open(file, 'r')
  let text: string, mtime: number
  try {
    const st = await fh.stat()
    mtime = Math.floor(st.mtimeMs / 1000)
    const len = Math.min(st.size, 1024 * 1024)
    const buf = Buffer.alloc(len)
    await fh.read(buf, 0, len, st.size - len)
    text = buf.toString('utf8')
  } finally { await fh.close() }
  const line = text.split('\n').reverse().find((l) => l.includes('"rate_limits":{'))
  if (!line) return null
  const rl = findRateLimits(JSON.parse(line))
  if (!rl) return null
  const windows = [rl.primary, rl.secondary]
    .map((w: any) => w && win(labelFor(w.window_minutes ?? 300), w.used_percent, w.resets_at, now))
    .filter((w): w is LimitWindow => !!w)
  return windows.length ? { id: 'codex', name: 'CODEX', at: mtime, windows } : null
}

let last: ProviderLimits[] = []

async function refresh(): Promise<void> {
  const now = Math.floor(Date.now() / 1000)
  const out: ProviderLimits[] = []
  for (const load of [claude, codex]) {
    try { const p = await load(now); if (p) out.push(p) } catch { /* no data: don't show it */ }
  }
  last = out
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('limits', out)
}

export function startLimits(): void {
  ipcMain.handle('limits:get', () => last)
  refresh()
  setInterval(refresh, 60_000)
}

import { ipcMain } from 'electron'
import { readdir, readFile, stat, open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * For pi in the status bar: how full its context is (from its session log) and how fast its
 * model writes (from a llama.cpp server's /metrics, when the model runs on one).
 */
export interface PiStats {
  address: string
  model: string | null
  contextUsed: number | null
  contextWindow: number | null
  tokensPerSecond: number | null
  live: boolean // generating right now
}

const AGENT_DIR = join(homedir(), '.pi/agent')

interface ModelInfo { baseUrl: string | null; contextWindow: number | null }
async function modelInfo(provider: string, model: string): Promise<ModelInfo> {
  try {
    const m = JSON.parse(await readFile(join(AGENT_DIR, 'models.json'), 'utf8'))
    const p = m.providers?.[provider]
    const md = p?.models?.find((x: any) => x.id === model)
    return { baseUrl: p?.baseUrl ?? null, contextWindow: md?.contextWindow ?? null }
  } catch { return { baseUrl: null, contextWindow: null } }
}

/** The session log a pi in `cwd` writes now: the newest one there, if touched since it started. */
async function sessionLog(cwd: string, since: number): Promise<string | null> {
  const dir = join(AGENT_DIR, 'sessions', '--' + cwd.replace(/^\//, '').replace(/\//g, '-') + '--')
  const files = await readdir(dir).catch(() => [] as string[])
  let best: string | null = null, bestM = 0
  for (const f of files) {
    if (!f.endsWith('.jsonl')) continue
    const m = (await stat(join(dir, f))).mtimeMs
    if (m > bestM) { bestM = m; best = join(dir, f) }
  }
  return best && bestM >= since - 5000 ? best : null
}

async function tail(file: string, bytes = 256 * 1024): Promise<string> {
  const fh = await open(file, 'r')
  try {
    const { size } = await fh.stat()
    const len = Math.min(size, bytes)
    const buf = Buffer.alloc(len)
    await fh.read(buf, 0, len, size - len)
    return buf.toString('utf8')
  } finally { await fh.close() }
}

/** The last answer with token counts: its model and how much context it filled. */
async function lastUsage(file: string) {
  const lines = (await tail(file)).split('\n').reverse()
  for (const l of lines) {
    if (!l.includes('"usage"')) continue
    try {
      const m = JSON.parse(l).message
      const u = m?.usage
      if (!u || !(u.totalTokens > 0)) continue
      return { provider: m.provider as string, model: m.model as string, used: u.totalTokens as number }
    } catch { /* a cut line */ }
  }
  return null
}

/** llama.cpp counters per server, to turn into a rate between two looks. */
const samples = new Map<string, { tokens: number; seconds: number; rate: number | null }>()
async function speed(baseUrl: string): Promise<{ rate: number | null; live: boolean }> {
  const origin = new URL(baseUrl).origin
  try {
    const text = await (await fetch(origin + '/metrics', { signal: AbortSignal.timeout(1500) })).text()
    const num = (k: string) => Number(new RegExp(`^llamacpp:${k} ([\\d.e+-]+)`, 'm').exec(text)?.[1] ?? NaN)
    const tokens = num('tokens_predicted_total'), seconds = num('tokens_predicted_seconds_total')
    const busy = num('requests_processing') > 0
    if (!Number.isFinite(tokens) || !Number.isFinite(seconds)) return { rate: null, live: false }
    const prev = samples.get(origin)
    let rate = prev?.rate ?? (seconds > 0 ? tokens / seconds : null)
    if (prev && seconds > prev.seconds && tokens > prev.tokens) rate = (tokens - prev.tokens) / (seconds - prev.seconds)
    samples.set(origin, { tokens, seconds, rate })
    return { rate, live: busy }
  } catch { return { rate: null, live: false } }
}

export async function piStats(terminals: { address: string; cwd: string; created_ms: number }[]): Promise<PiStats[]> {
  const out: PiStats[] = []
  for (const t of terminals) {
    const s: PiStats = { address: t.address, model: null, contextUsed: null, contextWindow: null, tokensPerSecond: null, live: false }
    const log = await sessionLog(t.cwd, t.created_ms)
    const u = log ? await lastUsage(log) : null
    if (u) {
      const info = await modelInfo(u.provider, u.model)
      s.model = u.model
      s.contextUsed = u.used
      s.contextWindow = info.contextWindow
      if (info.baseUrl) { const sp = await speed(info.baseUrl); s.tokensPerSecond = sp.rate; s.live = sp.live }
    }
    out.push(s)
  }
  return out
}

export function registerPiStats(): void {
  ipcMain.handle('pi:stats', (_e, terminals) => piStats(terminals))
}

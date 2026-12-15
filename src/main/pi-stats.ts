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

/** The model a session switched to last (a model_change line), for before its first answer. */
async function lastModel(file: string): Promise<{ provider: string; model: string } | null> {
  const lines = (await tail(file)).split('\n').reverse()
  for (const l of lines) {
    if (!l.includes('"model_change"')) continue
    try { const j = JSON.parse(l); return { provider: j.provider, model: j.modelId } } catch { /* cut */ }
  }
  return null
}

/** pi's model from its command line (--model provider/id), else its configured default. */
async function startModel(argv: string[]): Promise<{ provider: string; model: string } | null> {
  const i = argv.findIndex((a) => a === '--model' || a.startsWith('--model='))
  const v = i < 0 ? null : argv[i].includes('=') ? argv[i].split('=')[1] : argv[i + 1]
  if (v?.includes('/')) { const [provider, ...rest] = v.split('/'); return { provider, model: rest.join('/').split(':')[0] } }
  try {
    const st = JSON.parse(await readFile(join(AGENT_DIR, 'settings.json'), 'utf8'))
    if (st.defaultProvider && st.defaultModel) return { provider: st.defaultProvider, model: st.defaultModel }
  } catch { /* none */ }
  return null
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

/**
 * llama.cpp speed, live: /slots counts tokens of the answer being written (n_decoded) as it
 * goes, while /metrics totals only move when an answer ends. Between two looks a second
 * apart, the decoded difference is the speed now; when idle, the last speed seen stays.
 */
interface Seen { task: number; decoded: number; at: number; rate: number | null; ctx: number | null }
const seen = new Map<string, Seen>()
async function speed(baseUrl: string): Promise<{ rate: number | null; live: boolean; ctx: number | null }> {
  const origin = new URL(baseUrl).origin
  const prev = seen.get(origin)
  try {
    const slots = await (await fetch(origin + '/slots', { signal: AbortSignal.timeout(1500) })).json() as any[]
    const s = slots.find((x) => x.is_processing)
    const now = Date.now()
    if (s) {
      const decoded = Number(s.n_decoded ?? s.next_token?.[0]?.n_decoded ?? 0)
      const task = Number(s.id_task ?? 0)
      const ctx = Number(s.n_prompt_tokens ?? 0) + decoded
      let rate = prev?.rate ?? null
      if (prev && prev.task === task && decoded > prev.decoded && now > prev.at) {
        const r = ((decoded - prev.decoded) * 1000) / (now - prev.at)
        rate = prev.rate != null && prev.task === task ? 0.6 * r + 0.4 * prev.rate : r // a steadier number to read
      }
      seen.set(origin, { task, decoded, at: now, rate, ctx })
      return { rate, live: true, ctx }
    }
    if (prev) { prev.task = -1; return { rate: prev.rate, live: false, ctx: null } }
  } catch { /* not llama.cpp, or no /slots */ }
  // Before any answer was seen live: the server's average so far.
  try {
    const text = await (await fetch(origin + '/metrics', { signal: AbortSignal.timeout(1500) })).text()
    const num = (k: string) => Number(new RegExp(`^llamacpp:${k} ([\\d.e+-]+)`, 'm').exec(text)?.[1] ?? NaN)
    const t = num('tokens_predicted_total'), sec = num('tokens_predicted_seconds_total')
    return { rate: sec > 0 ? t / sec : null, live: false, ctx: null }
  } catch { return { rate: null, live: false, ctx: null } }
}

export async function piStats(terminals: { address: string; cwd: string; created_ms: number; argv?: string[] }[]): Promise<PiStats[]> {
  const out: PiStats[] = []
  for (const t of terminals) {
    const s: PiStats = { address: t.address, model: null, contextUsed: null, contextWindow: null, tokensPerSecond: null, live: false }
    const log = await sessionLog(t.cwd, t.created_ms)
    const u = log ? await lastUsage(log) : null
    // Before the first answer is logged, the model still tells the window and the server.
    const m = u ?? (log ? await lastModel(log) : null) ?? (await startModel(t.argv ?? []))
    if (m) {
      const info = await modelInfo(m.provider, m.model)
      s.model = m.model
      s.contextUsed = u?.used ?? null
      s.contextWindow = info.contextWindow
      if (info.baseUrl) {
        const sp = await speed(info.baseUrl)
        s.tokensPerSecond = sp.rate
        s.live = sp.live
        if (sp.ctx) s.contextUsed = Math.max(s.contextUsed ?? 0, sp.ctx) // the answer being written fills it now
      }
    }
    out.push(s)
  }
  return out
}

export function registerPiStats(): void {
  ipcMain.handle('pi:stats', (_e, terminals) => piStats(terminals))
}

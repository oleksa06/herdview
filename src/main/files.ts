import { BrowserWindow, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { watch, type FSWatcher } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** Read-only file access for the Files and Changes panels (this machine only). */

export interface Entry { name: string; dir: boolean }
export type Mark = 'A' | 'M' | 'D' | 'U'
export interface RepoStatus { root: string | null; branch: string | null; marks: Record<string, Mark> }

const PER_FOLDER = 500
const PREVIEW_MAX = 400_000

function git(args: string[], cwd: string): Promise<string> {
  // Reads write nothing under .git (no index refresh, no fsmonitor), as Herdr's panels do.
  const READ = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'diff.autoRefreshIndex=false']
  return new Promise((resolve, reject) =>
    execFile('git', [...READ, ...args], { cwd, maxBuffer: 64 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out)))
  )
}

export async function listDir(dir: string): Promise<{ entries: Entry[]; more: boolean }> {
  const all = await readdir(dir, { withFileTypes: true })
  const entries: Entry[] = []
  for (const d of all) {
    if (d.name === '.git') continue
    let isDir = d.isDirectory()
    if (d.isSymbolicLink()) isDir = await stat(join(dir, d.name)).then((s) => s.isDirectory(), () => false)
    entries.push({ name: d.name, dir: isDir })
  }
  entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
  return { entries: entries.slice(0, PER_FOLDER), more: entries.length > PER_FOLDER }
}

/** Changed files of the repo around `cwd`, by absolute path, like `git status`. */
export async function repoStatus(cwd: string): Promise<RepoStatus> {
  let root: string
  try { root = (await git(['rev-parse', '--show-toplevel'], cwd)).trim() } catch { return { root: null, branch: null, marks: {} } }
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD'], root).then((s) => s.trim(), () => null)
  const out = await git(['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'], root).catch(() => '')
  const marks: Record<string, Mark> = {}
  for (const e of out.split('\0').filter(Boolean)) {
    const xy = e.slice(0, 2)
    marks[join(root, e.slice(3))] = xy === '??' || xy.includes('A') ? 'A' : xy.includes('U') ? 'U' : xy.includes('D') ? 'D' : 'M'
  }
  return { root, branch, marks }
}

export interface ChangedFile { path: string; status: Mark; fresh: boolean; add: number; del: number; binary: boolean }
export interface Changes { root: string | null; branch: string | null; hasHead: boolean; files: ChangedFile[]; limited: boolean; error: string | null }

const run = (args: string[], cwd: string) => git(args, cwd).then((out) => ({ ok: true, out }), (e) => ({ ok: false, out: String(e?.stderr || e?.message || e) }))

/** Uncommitted changes of the repo around `cwd`, with line counts (Herdr's Changes panel). */
export async function changes(cwd: string): Promise<Changes> {
  const top = await run(['rev-parse', '--show-toplevel'], cwd)
  if (!top.ok) return { root: null, branch: null, hasHead: false, files: [], limited: false, error: 'Не git-репозиторий' }
  const root = top.out.trim()
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD'], root).then((x) => x.trim(), () => null)
  const st = await run(['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'], root)
  if (!st.ok) return { root, branch, hasHead: false, files: [], limited: false, error: st.out }
  const entries = st.out.split('\0').filter(Boolean)
  const shown = entries.slice(0, 1000)
  const hasHead = (await run(['rev-parse', '--verify', 'HEAD'], root)).ok
  const stats: Record<string, { add: number; del: number; binary: boolean }> = {}
  const outs = hasHead
    ? [await run(['diff', 'HEAD', '--numstat', '-z', '--no-renames'], root)]
    : [await run(['diff', '--cached', '--numstat', '-z', '--no-renames'], root), await run(['diff', '--numstat', '-z', '--no-renames'], root)]
  for (const r of outs) {
    if (!r.ok) continue
    for (const e of r.out.split('\0')) {
      const [a, d, ...parts] = e.split('\t')
      if (!parts.length) continue
      const path = parts.join('\t'), old = stats[path] ?? { add: 0, del: 0, binary: false }
      stats[path] = { add: old.add + (Number(a) || 0), del: old.del + (Number(d) || 0), binary: a === '-' }
    }
  }
  const files: ChangedFile[] = []
  for (const e of shown) {
    const xy = e.slice(0, 2), path = e.slice(3), fresh = xy === '??'
    const conflict = xy.includes('U') || xy === 'AA' || xy === 'DD'
    const status: Mark = conflict ? 'U' : xy.includes('D') ? 'D' : fresh || xy.includes('A') ? 'A' : 'M'
    let stat = stats[path] ?? { add: 0, del: 0, binary: false }
    if (fresh) {
      // New files aren't in git's numbers: count their lines (text only, bounded).
      const t = await readText(join(root, path))
      stat = t.text != null ? { add: countLines(t.text), del: 0, binary: false } : { add: 0, del: 0, binary: true }
    }
    files.push({ path, status, fresh, ...stat })
  }
  return { root, branch, hasHead, files, limited: entries.length > 1000, error: null }
}

const countLines = (t: string) => (t ? t.split('\n').length - Number(t.endsWith('\n')) : 0)

/** One file's diff against HEAD as lines; a new file shows as all additions. */
export async function fileDiff(root: string, path: string, fresh: boolean, hasHead: boolean): Promise<string[]> {
  if (fresh || !hasHead) {
    const t = await readText(join(root, path))
    if (t.text == null) return [t.error ?? 'Нет предпросмотра']
    const lines = t.text.replace(/\n$/, '').split('\n')
    return [`@@ -0,0 +1,${lines.length} @@`, ...lines.slice(0, 3000).map((l) => '+' + l)]
  }
  const r = await run(['diff', 'HEAD', '--no-ext-diff', '--no-textconv', '--no-color', '--', path], root)
  if (!r.ok) return [r.out]
  const all = r.out.slice(0, 1_000_000).replace(/\n$/, '').split('\n')
  const first = all.findIndex((l) => l.startsWith('@@') || l.startsWith('Binary'))
  return first < 0 ? ['Нет текстового диффа'] : all.slice(first, first + 5000)
}

/** Commit everything, as Herdr's Changes panel does: `git add -A` then `git commit -m`. */
export async function commitAll(root: string, message: string): Promise<{ ok: boolean; output: string }> {
  for (const args of [['add', '-A'], ['commit', '-m', message]]) {
    const r = await new Promise<{ ok: boolean; out: string }>((resolve) =>
      execFile('git', args, { cwd: root }, (err, out, errOut) => resolve({ ok: !err, out: (err ? errOut || out : out).trim() })))
    if (!r.ok) return { ok: false, output: r.out }
    if (args[0] === 'commit') return { ok: true, output: r.out.split('\n')[0] }
  }
  return { ok: false, output: '' }
}

/** A text file for preview: at most PREVIEW_MAX bytes; binary files are refused. */
export async function readText(path: string): Promise<{ text: string | null; error: string | null; truncated: boolean }> {
  try {
    const fh = await open(path, 'r')
    try {
      const { size } = await fh.stat()
      const buf = Buffer.alloc(Math.min(size, PREVIEW_MAX))
      await fh.read(buf, 0, buf.length, 0)
      if (buf.includes(0)) return { text: null, error: 'Двоичный файл — без предпросмотра', truncated: false }
      return { text: buf.toString('utf8'), error: null, truncated: size > PREVIEW_MAX }
    } finally { await fh.close() }
  } catch (e) {
    return { text: null, error: `Не удалось прочитать: ${(e as Error).message}`, truncated: false }
  }
}

/** Folder watches for the open tree: one non-recursive watch per shown folder. */
const watchers = new Map<string, FSWatcher>()
let timer: NodeJS.Timeout | null = null
const dirty = new Set<string>()

function notify(dir: string): void {
  dirty.add(dir)
  timer ??= setTimeout(() => {
    timer = null
    const dirs = [...dirty]
    dirty.clear()
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('files:changed', dirs)
  }, 250)
}

function setWatched(dirs: string[]): void {
  const want = new Set(dirs)
  for (const [d, w] of watchers) if (!want.has(d)) { w.close(); watchers.delete(d) }
  for (const d of want) {
    if (watchers.has(d)) continue
    try {
      const w = watch(d, { persistent: false }, () => notify(d))
      w.on('error', () => { w.close(); watchers.delete(d) })
      watchers.set(d, w)
    } catch { /* gone or not allowed */ }
  }
}

export function registerFiles(): void {
  ipcMain.handle('files:list', (_e, dir: string) => listDir(dir))
  ipcMain.handle('files:status', (_e, cwd: string) => repoStatus(cwd))
  ipcMain.handle('files:read', (_e, path: string) => readText(path))
  ipcMain.handle('git:changes', (_e, cwd: string) => changes(cwd))
  ipcMain.handle('git:diff', (_e, root: string, path: string, fresh: boolean, hasHead: boolean) => fileDiff(root, path, fresh, hasHead))
  ipcMain.handle('git:commit', (_e, root: string, message: string) => commitAll(root, message))
  ipcMain.on('files:watch', (_e, dirs: string[]) => setWatched(dirs))
}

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
  ipcMain.on('files:watch', (_e, dirs: string[]) => setWatched(dirs))
}

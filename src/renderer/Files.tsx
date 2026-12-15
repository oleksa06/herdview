import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import hljs from 'highlight.js/lib/common'
import type { FileEntry, FileMark, RepoStatus, TextFile } from '../shared/types'

const MARK_TITLE: Record<FileMark, string> = { A: 'новый', M: 'изменён', D: 'удалён', U: 'конфликт' }
const join = (a: string, b: string) => (a.endsWith('/') ? a + b : `${a}/${b}`)
const LANG: Record<string, string> = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  py: 'python', rs: 'rust', go: 'go', rb: 'ruby', sh: 'bash', fish: 'bash', zsh: 'bash', bash: 'bash', md: 'markdown', json: 'json', jsonc: 'json',
  yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', css: 'css', scss: 'scss', html: 'xml', xml: 'xml', svg: 'xml', vue: 'xml', svelte: 'xml',
  c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', java: 'java', kt: 'kotlin', swift: 'swift', lua: 'lua', sql: 'sql', php: 'php', diff: 'diff'
}

interface Ctx { root: string; open: Set<string>; file: string | null }

/** Files beside the terminals, like Herdr's: the active terminal's folder, read-only. */
export default function Files({ cwd, home, width }: { cwd: string | null; home: string; width: number }) {
  const [entries, setEntries] = useState<Map<string, FileEntry[]>>(new Map())
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [status, setStatus] = useState<RepoStatus>({ root: null, branch: null, marks: {} })
  const [file, setFile] = useState<string | null>(null)
  const [preview, setPreview] = useState<TextFile | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [limited, setLimited] = useState(false)
  const saved = useRef(new Map<string, Ctx>()) // per folder: what was open, which file was shown
  const root = cwd

  const load = useCallback(async (dir: string) => {
    try {
      const r = await window.wb.files.list(dir)
      setEntries((m) => new Map(m).set(dir, r.entries))
      if (r.more) setLimited(true)
    } catch (e) {
      if (dir === root) setError(String((e as Error).message ?? e))
    }
  }, [root])

  const refreshStatus = useCallback(() => {
    if (root) window.wb.files.status(root).then(setStatus).catch(() => {})
  }, [root])

  // A new folder: remember the old one's tree, restore this one's.
  useEffect(() => {
    if (!root) return
    const back = saved.current.get(root)
    const o = back?.open ?? new Set<string>()
    setEntries(new Map()); setOpen(o); setFile(back?.file ?? null); setError(null); setLimited(false)
    load(root)
    for (const d of o) load(d)
    refreshStatus()
  }, [root])
  useEffect(() => { if (root) saved.current.set(root, { root, open, file }) }, [root, open, file])

  // Watch what's shown; git status also on a timer (changes deep in closed folders).
  useEffect(() => {
    if (!root) return
    const dirs = [root, ...open]
    if (status.root) dirs.push(join(status.root, '.git'))
    window.wb.files.watch(dirs)
    return () => window.wb.files.watch([])
  }, [root, open, status.root])
  useEffect(() => window.wb.files.onChanged((dirs) => {
    for (const d of dirs) if (d === root || open.has(d)) load(d)
    refreshStatus()
    if (file && dirs.some((d) => file.startsWith(d + '/'))) window.wb.files.read(file).then(setPreview)
  }), [root, open, file, load, refreshStatus])
  useEffect(() => {
    const id = setInterval(refreshStatus, 10000)
    return () => clearInterval(id)
  }, [refreshStatus])

  useEffect(() => {
    if (!file) { setPreview(null); return }
    let alive = true
    window.wb.files.read(file).then((r) => alive && setPreview(r))
    return () => { alive = false }
  }, [file])

  const toggle = (dir: string) => {
    const next = new Set(open)
    if (next.has(dir)) { for (const d of [...next]) if (d === dir || d.startsWith(dir + '/')) next.delete(d) }
    else { next.add(dir); if (!entries.has(dir)) load(dir) }
    setOpen(next)
  }

  // Folders holding changes get a quiet dot, so a change deep inside isn't missed.
  const changedDirs = useMemo(() => {
    const s = new Set<string>()
    for (const p of Object.keys(status.marks)) {
      let d = p.slice(0, p.lastIndexOf('/'))
      while (d.length > 1 && !s.has(d)) { s.add(d); d = d.slice(0, d.lastIndexOf('/')) }
    }
    return s
  }, [status.marks])

  const rows: React.ReactNode[] = []
  const walk = (dir: string, depth: number) => {
    for (const e of entries.get(dir) ?? []) {
      if (rows.length > 5000) return
      const path = join(dir, e.name)
      const mark = status.marks[path]
      const isOpen = open.has(path)
      rows.push(
        <div key={path} className={`frow ${file === path ? 'on' : ''} ${mark ? 'm' + mark : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }} title={path}
          onClick={() => (e.dir ? toggle(path) : setFile(path))}>
          <span className="fchev">{e.dir ? (isOpen ? '▾' : '▸') : ''}</span>
          <span className={`ficon ${e.dir ? 'dir' : ''}`} />
          <span className="fname">{e.name}</span>
          {mark && <span className="fmark" title={MARK_TITLE[mark]}>{mark}</span>}
          {!mark && e.dir && changedDirs.has(path) && <span className="fdot" />}
        </div>
      )
      if (e.dir && isOpen) walk(path, depth + 1)
    }
  }
  if (root) walk(root, 0)

  const short = (p: string) => (home && p.startsWith(home) ? '~' + p.slice(home.length) : p)
  const ext = file?.split('/').pop()?.split('.').pop()?.toLowerCase() ?? ''
  const html = useMemo(() => {
    if (!preview?.text) return null
    const lang = LANG[ext]
    try {
      return lang && hljs.getLanguage(lang) ? hljs.highlight(preview.text, { language: lang }).value : null
    } catch { return null }
  }, [preview, ext])

  if (!root) return <section className="files" style={{ width }}><div className="fempty">Нет активного терминала</div></section>

  return (
    <section className="files" style={{ width }}>
      <div className="fhead">
        <span className="fpath" title={root}><bdi>{short(root)}</bdi></span>
        {status.branch && <span className="fbranch">⎇ {status.branch}</span>}
        <button className="pbtn" title="Обновить" onClick={() => { load(root); for (const d of open) load(d); refreshStatus() }}>↻</button>
      </div>
      <div className={`ftree ${file ? 'half' : ''}`}>
        {error && <div className="fempty">{error}</div>}
        {rows}
        {limited && <div className="fempty">Показаны не все файлы (больше 500 в папке)</div>}
      </div>
      {file && (
        <div className="fpreview">
          <div className="fphead">
            <span className="fpname" title={file}>{file.startsWith(root + '/') ? file.slice(root.length + 1) : short(file)}</span>
            <button className="pbtn" title="Копировать путь" onClick={() => navigator.clipboard.writeText(file)}>⧉</button>
            <button className="pbtn" title="Закрыть" onClick={() => setFile(null)}>✕</button>
          </div>
          <div className="fcode">
            {preview?.error && <div className="fempty">{preview.error}</div>}
            {preview?.text != null && (html != null
              ? <pre className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
              : <pre>{preview.text}</pre>)}
            {preview?.truncated && <div className="fempty">… файл обрезан (больше 400 КБ)</div>}
          </div>
        </div>
      )}
    </section>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangedFile, Changes as ChangesData } from '../shared/types'

const EMPTY: ChangesData = { root: null, branch: null, hasHead: false, files: [], limited: false, error: null }

/** Uncommitted changes of the active terminal's repo, a diff per file, and a commit box (Herdr's Changes). */
export default function Changes({ cwd, width }: { cwd: string | null; width: number }) {
  const [data, setData] = useState<ChangesData>(EMPTY)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [closed, setClosed] = useState(false) // the user closed the diff: don't reopen the first file
  const [lines, setLines] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const seq = useRef(0)

  const refresh = useCallback(async () => {
    if (!cwd) { setData(EMPTY); return }
    const my = ++seq.current
    setLoading(true)
    const d = await window.wb.git.changes(cwd).catch((e) => ({ ...EMPTY, error: String(e) }))
    if (my !== seq.current) return
    setData(d)
    setLoading(false)
  }, [cwd])

  useEffect(() => { setOpen(null); setClosed(false); setNote(null); refresh() }, [cwd])
  useEffect(() => {
    const id = setInterval(refresh, 5000)
    return () => clearInterval(id)
  }, [refresh])
  useEffect(() => {
    if (!data.root) return
    window.wb.files.watch([data.root, data.root + '/.git'])
    const off = window.wb.files.onChanged(() => refresh())
    return () => { off(); window.wb.files.watch([]) }
  }, [data.root, refresh])

  // The first file's diff shows until another is picked (as in Herdr); a file that's gone closes.
  const file = data.files.find((f) => f.path === open)
  useEffect(() => {
    if (open && !file) setOpen(null)
    else if (!open && !closed && data.files.length) setOpen(data.files[0].path)
  }, [data, open, closed])
  useEffect(() => {
    if (!file || !data.root) { setLines([]); return }
    let alive = true
    window.wb.git.diff(data.root, file.path, file.fresh, data.hasHead).then((l) => alive && setLines(l))
    return () => { alive = false }
  }, [file?.path, file?.add, file?.del, data.root])

  const total = data.files.reduce((a, f) => ({ add: a.add + f.add, del: a.del + f.del }), { add: 0, del: 0 })
  const canCommit = !!data.root && !!message.trim() && data.files.length > 0 && !busy

  const commit = async () => {
    if (!canCommit) return
    setBusy(true); setNote(null)
    const r = await window.wb.git.commit(data.root!, message.trim())
    setBusy(false)
    setNote({ ok: r.ok, text: r.ok ? r.output : `Коммит не прошёл: ${r.output}` })
    if (r.ok) { setMessage(''); setOpen(null); setClosed(false) }
    refresh()
  }

  const row = (f: ChangedFile) => {
    const slash = f.path.lastIndexOf('/')
    return (
      <div key={f.path} className={`crow m${f.status} ${f.path === open ? 'on' : ''}`} title={f.path}
        onClick={() => { setOpen(f.path); setClosed(false) }}>
        <span className="cmark">{f.status}</span>
        <span className="cname">{f.path.slice(slash + 1)}</span>
        {slash > 0 && <span className="cdir">{f.path.slice(0, slash)}</span>}
        <span className="cstat">
          {f.binary ? <span className="cbin">bin</span> : <>
            {f.add > 0 && <span className="cadd">+{f.add}</span>}
            {f.del > 0 && <span className="cdel">−{f.del}</span>}
          </>}
        </span>
      </div>
    )
  }

  const lineClass = (l: string) =>
    l.startsWith('@@') ? 'dh' : l.startsWith('+') ? 'da' : l.startsWith('-') ? 'dd' : l.startsWith('\\') ? 'dm' : ''

  return (
    <section className="files changes" style={{ width }}>
      <div className="fhead">
        <span className="fpath">{data.root ? data.root.split('/').pop() : 'Changes'}</span>
        {data.branch && <span className="fbranch">⎇ {data.branch}</span>}
        {data.files.length > 0 && (
          <span className="ctotal">{data.files.length} · <span className="cadd">+{total.add}</span> <span className="cdel">−{total.del}</span></span>
        )}
        <button className="pbtn" title="Обновить" onClick={refresh}>{loading ? '…' : '↻'}</button>
      </div>
      <div className={`ftree ${open ? 'half' : ''}`}>
        {!cwd && <div className="fempty">Нет активного терминала</div>}
        {data.error && <div className="fempty">{data.error}</div>}
        {cwd && !data.error && data.root && !data.files.length && <div className="fempty">Нет незакоммиченных изменений</div>}
        {data.files.map(row)}
        {data.limited && <div className="fempty">Показаны первые 1000 файлов</div>}
      </div>
      {open && file && (
        <div className="fpreview">
          <div className="fphead">
            <span className="fpname">{file.path}</span>
            <button className="pbtn" title="Закрыть дифф" onClick={() => { setOpen(null); setClosed(true) }}>✕</button>
          </div>
          <div className="fcode">
            <pre className="diff">{lines.map((l, i) => <div key={i} className={lineClass(l)}>{l || ' '}</div>)}</pre>
          </div>
        </div>
      )}
      {data.root && (
        <div className="cfoot">
          {note && <div className={`cnote ${note.ok ? 'ok' : 'err'}`}>{note.text}</div>}
          <div className="cbox">
            <input className="url" placeholder="Сообщение коммита" value={message} spellCheck={false}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') commit() }} />
            <button className="cbtn" disabled={!canCommit} onClick={commit}
              title="git add -A и git commit — всё, что в списке">{busy ? '…' : 'Commit'}</button>
          </div>
        </div>
      )}
    </section>
  )
}

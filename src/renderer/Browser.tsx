import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BrowserState, HcState } from '../shared/types'
import { tabAgent } from './model'
import { useNow } from './useHc'

const EMPTY: BrowserState = { tabs: [], active: null, downloads: [] }
const shown = (url: string) => (url === 'about:blank' ? '' : url)

/**
 * Tab strip, address bar and the page area. The page itself is a native WebContentsView
 * that the main process lays over `.page` at the bounds reported from here.
 */
interface Props {
  addressFocus: number
  hc: HcState
  /** Show an agent's terminal (from the "working in this tab" bar). */
  onShowTerminal: (addr: string) => void
  /** Something of ours is drawn over the page (palette, a column being dragged): hide the page. */
  covered: boolean
  width: number
  zoom: number
}

export default function Browser({ addressFocus, hc, onShowTerminal, covered, width, zoom }: Props) {
  const now = useNow(2000)
  const [st, setSt] = useState<BrowserState>(EMPTY)
  const page = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string | null>(null) // what's being typed, else the URL
  const tab = st.tabs.find((t) => t.id === st.active)

  useEffect(() => {
    window.wb.browser.state().then(setSt)
    return window.wb.browser.onState(setSt)
  }, [])

  // Report the page area's place so the native view follows it; hide it when unmounted.
  useLayoutEffect(() => {
    const el = page.current!
    const send = () => {
      if (covered) return window.wb.browser.bounds(null)
      // CSS pixels → window pixels: the app's zoom (Ctrl+= / Ctrl+-) scales the page area too.
      const r = el.getBoundingClientRect(), z = window.wb.zoom.get()
      window.wb.browser.bounds({ x: r.left * z, y: r.top * z, width: r.width * z, height: r.height * z })
    }
    send()
    const ro = new ResizeObserver(send)
    ro.observe(el)
    window.addEventListener('resize', send)
    return () => { ro.disconnect(); window.removeEventListener('resize', send); window.wb.browser.bounds(null) }
  }, [covered, zoom])

  // Ctrl+L / Ctrl+T (also from inside a page) put the cursor in the address bar.
  useEffect(() => {
    if (!addressFocus) return
    setDraft(null)
    setTimeout(() => { input.current?.focus(); input.current?.select() })
  }, [addressFocus])
  useEffect(() => setDraft(null), [st.active, tab?.url])

  const go = () => {
    if (tab && draft != null && draft.trim()) window.wb.browser.navigate(tab.id, draft)
    setDraft(null)
    window.wb.browser.focusPage()
  }
  const dl = st.downloads[st.downloads.length - 1]

  return (
    <section className="brow" style={{ width }}>
      <div className="btabs">
        {st.tabs.map((t) => (
          <div key={t.id} role="button" className={`btab ${t.id === st.active ? 'on' : ''}`} title={t.url}
            onClick={() => window.wb.browser.select(t.id)}
            onAuxClick={(e) => { if (e.button === 1) window.wb.browser.close(t.id) }}>
            {t.loading ? <span className="bspin" /> : t.favicon ? <img className="bfav" src={t.favicon} alt="" /> : <span className="bfav none" />}
            {(() => { const a = tabAgent(t.agent, hc, now); return a && <span className="dot pulse" title={`${a.label} работает в этой вкладке`} style={{ background: a.color }} /> })()}
            <span className="btitle">{t.title && t.title !== 'about:blank' ? t.title : 'Новая вкладка'}</span>
            <button className="wclose" title="Закрыть вкладку"
              onClick={(e) => { e.stopPropagation(); window.wb.browser.close(t.id) }}>✕</button>
          </div>
        ))}
        <button className="btab-add" title="Новая вкладка (Ctrl+T)"
          onClick={async () => { await window.wb.browser.create(); input.current?.focus() }}>+</button>
      </div>
      <div className="addr">
        <button className="navb" disabled={!tab?.canBack} title="Назад (Alt+←)" onClick={() => tab && window.wb.browser.navigate(tab.id, 'back')}>‹</button>
        <button className="navb" disabled={!tab?.canForward} title="Вперёд (Alt+→)" onClick={() => tab && window.wb.browser.navigate(tab.id, 'forward')}>›</button>
        <button className="navb" title={tab?.loading ? 'Остановить' : 'Обновить (Ctrl+R)'}
          onClick={() => tab && window.wb.browser.navigate(tab.id, tab.loading ? 'stop' : 'reload')}>{tab?.loading ? '✕' : '↻'}</button>
        <input ref={input} className="url" placeholder="адрес или поиск" spellCheck={false}
          value={draft ?? shown(tab?.url ?? '')}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') go()
            if (e.key === 'Escape') { setDraft(null); window.wb.browser.focusPage() }
          }} />
        {dl && (
          <span className={`dl ${dl.state}`} title={dl.path}>
            ⬇ {dl.name}{dl.state === 'progressing' && dl.total > 0 ? ` ${Math.round((dl.received / dl.total) * 100)}%` : dl.state === 'completed' ? ' ✓' : dl.state === 'progressing' ? '' : ' ✕'}
          </span>
        )}
      </div>
      <div className="page" ref={page} />
      {(() => {
        // Nothing is locked: this only says who else is clicking here.
        const a = tab && tabAgent(tab.agent, hc, now)
        if (!a) return null
        return (
          <div className="bbanner" style={{ ['--agent' as string]: a.color }}>
            <span className="dot pulse" style={{ background: a.color }} />
            <span>{a.label} работает в этой вкладке</span>
            {a.terminal && <span className="baddr">{a.terminal}</span>}
            {a.terminal && <button className="bjump" onClick={() => onShowTerminal(a.terminal!)}>к терминалу</button>}
          </div>
        )
      })()}
    </section>
  )
}

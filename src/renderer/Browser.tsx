import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BrowserState, HcState } from '../shared/types'
import { tabAgent } from './model'
import { useNow } from './useHc'
import { usePrefs } from './prefs'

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
  width: number | string
  zoom: number
}

export default function Browser({ addressFocus, hc, onShowTerminal, covered, width, zoom }: Props) {
  const now = useNow(2000)
  const prefs = usePrefs()
  const [st, setSt] = useState<BrowserState>(EMPTY)
  const page = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string | null>(null) // what's being typed, else the URL
  const tab = st.tabs.find((t) => t.id === st.active)

  useEffect(() => {
    window.wb.browser.state().then(setSt)
    return window.wb.browser.onState(setSt)
  }, [])

  // While something of ours covers the page (palette, dragging a column), a picture of it
  // stands in for the native view, which can't be drawn over.
  const [still, setStill] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    let alive = true
    if (covered) {
      window.wb.browser.snapshot().then((url) => { if (alive) { setStill(url); setHidden(true) } })
    } else {
      setHidden(false)
      const t = setTimeout(() => alive && setStill(null), 150) // keep the picture until the page is back
      return () => { alive = false; clearTimeout(t) }
    }
    return () => { alive = false }
  }, [covered])

  // Report the page area's place so the native view follows it; hide it when unmounted.
  useLayoutEffect(() => {
    const el = page.current!
    const send = () => {
      if (hidden) return window.wb.browser.bounds(null)
      // CSS pixels → window pixels: the app's zoom (Ctrl+= / Ctrl+-) scales the page area too.
      const r = el.getBoundingClientRect(), z = window.wb.zoom.get()
      // The page is a rounded inner screen like the terminal panes; the native view gets the same corners.
      const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0
      window.wb.browser.bounds({ x: r.left * z, y: r.top * z, width: r.width * z, height: r.height * z, radius: radius * z })
    }
    send()
    const ro = new ResizeObserver(send)
    ro.observe(el)
    window.addEventListener('resize', send)
    return () => { ro.disconnect(); window.removeEventListener('resize', send); window.wb.browser.bounds(null) }
  }, [hidden, zoom])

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
            {t.human
              ? <span className="bhuman-mark" title={`${t.human} check: needs you`}>!</span>
              : (() => { const a = tabAgent(t.agent, hc, now); return a && <span className="dot pulse" title={`${a.label} is working in this tab`} style={{ background: a.color }} /> })()}
            <span className="btitle">{t.title && t.title !== 'about:blank' ? t.title : 'New tab'}</span>
            <button className="wclose" title="Close tab"
              onClick={(e) => { e.stopPropagation(); window.wb.browser.close(t.id) }}>✕</button>
          </div>
        ))}
        <button className="btab-add" title="New tab (Ctrl+T)"
          onClick={async () => { await window.wb.browser.create(); input.current?.focus() }}>+</button>
      </div>
      <div className="addr">
        <button className="navb" disabled={!tab?.canBack} title="Back (Alt+←)" onClick={() => tab && window.wb.browser.navigate(tab.id, 'back')}>‹</button>
        <button className="navb" disabled={!tab?.canForward} title="Forward (Alt+→)" onClick={() => tab && window.wb.browser.navigate(tab.id, 'forward')}>›</button>
        <button className="navb" title={tab?.loading ? 'Stop' : 'Reload (Ctrl+R)'}
          onClick={() => tab && window.wb.browser.navigate(tab.id, tab.loading ? 'stop' : 'reload')}>{tab?.loading ? '✕' : '↻'}</button>
        <input ref={input} className="url" placeholder="Search or enter address" spellCheck={false}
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
      <div className="page" ref={page}>
        {/* At its own size, anchored top-left: while a column is dragged it is cropped, not stretched. */}
        {still && <img className="still" src={still} alt=""
          onLoad={(e) => { e.currentTarget.style.width = `${e.currentTarget.naturalWidth / window.devicePixelRatio}px` }} />}
      </div>
      {tab?.human && (
        // Only a person can pass it: an agent that ran into it waits for the user.
        <div className="bbanner human">
          <span className="bhuman-mark">!</span>
          <span><b>{tab.human}</b> wants a person: complete the check on this page{tab.agent && now - tab.agent.at < 120_000 ? ', the agent is waiting' : ''}.</span>
          <button className="bjump" onClick={() => window.wb.browser.dismissHuman(tab.id)}>Done</button>
        </div>
      )}
      {!tab?.human && (() => {
        // Nothing is locked: this only says who else is clicking here.
        const a = tab && tabAgent(tab.agent, hc, now)
        if (!a || !prefs.agentBanner) return null
        return (
          <div className="bbanner" style={{ ['--agent' as string]: a.color }}>
            <span className="dot pulse" style={{ background: a.color }} />
            <span>{a.label} is working in this tab</span>
            {a.terminal && <span className="baddr">{a.terminal}</span>}
            {a.terminal && <button className="bjump" onClick={() => onShowTerminal(a.terminal!)}>Go to terminal</button>}
          </div>
        )
      })()}
    </section>
  )
}

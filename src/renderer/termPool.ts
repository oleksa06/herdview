import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import '@xterm/xterm/css/xterm.css'
import { getPrefs, onPrefs, termPx } from './prefs'
import type { Prefs } from '../shared/types'

/**
 * xterm.js instances live outside React, one per core terminal, each with its own
 * `hc attach` viewer in the main process. Switching tabs only moves the element.
 */
interface Entry { term: Terminal; fit: FitAddon; el: HTMLDivElement; attached: boolean; disposed: boolean; gl: WebglAddon | null }
const pool = new Map<string, Entry>()

const THEME = {
  background: '#0a0a0a', foreground: '#d6d6d6', cursor: '#fafafa', cursorAccent: '#0a0a0a',
  selectionBackground: '#ffffff33',
  black: '#1c1c1c', red: '#E06C75', green: '#8FC27A', yellow: '#E5C062', blue: '#7A9DFF', magenta: '#C792EA', cyan: '#5CC8BE', white: '#B4B2AC',
  brightBlack: '#5C6068', brightRed: '#F07F88', brightGreen: '#A6D98F', brightYellow: '#F2D27A', brightBlue: '#97B3FF', brightMagenta: '#D7A8F5', brightCyan: '#7FDCD3', brightWhite: '#ECEAE4'
}

window.wb.pty.onData((addr, data) => pool.get(addr)?.term.write(data))
window.wb.pty.onExit((addr) => {
  const e = pool.get(addr)
  if (!e || e.disposed) return
  // The viewer ended (ctrl+\\ detaches, or the core restarted): attach again while it lives.
  e.attached = false
  setTimeout(() => { if (!e.disposed && e.el.isConnected) attach(addr, e) }, 400)
})

function attach(addr: string, e: Entry): void {
  if (e.attached || e.disposed) return
  e.attached = true
  e.term.reset()
  window.wb.pty.open(addr, Math.max(e.term.cols, 2), Math.max(e.term.rows, 1))
}

function create(addr: string): Entry {
  const el = document.createElement('div')
  el.className = 'xterm-host'
  const term = new Terminal({ ...termOptions(getPrefs()), theme: THEME, scrollback: 10000, allowProposedApi: true, macOptionIsMeta: true })
  const fit = new FitAddon()
  term.loadAddon(fit)
  // Character widths as modern terminals (Ghostty, kitty) count them: emoji and CJK take two
  // cells. xterm.js defaults to Unicode 6, where many emoji take one, and lines drift.
  term.loadAddon(new Unicode11Addon())
  term.unicode.activeVersion = '11'
  // Links in the output (and OSC 8 hyperlinks) open in the shared browser panel.
  const openLink = (uri: string) => { if (/^https?:\/\//i.test(uri)) window.wb.browser.open(uri) }
  term.loadAddon(new WebLinksAddon((_e, uri) => openLink(uri)))
  term.options.linkHandler = { activate: (_e, uri) => openLink(uri), allowNonHttpProtocols: false }
  term.onData((d) => window.wb.pty.write(addr, d))
  term.onResize(({ cols, rows }) => window.wb.pty.resize(addr, cols, rows))
  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type === 'keydown' && ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
      // As in Herdr: Ctrl+Backspace deletes a word, Ctrl+←/→ move by word.
      const seq = ev.code === 'Backspace' ? '\x17' : ev.code === 'ArrowLeft' ? '\x1bb' : ev.code === 'ArrowRight' ? '\x1bf' : null
      if (seq) { window.wb.pty.write(addr, seq); ev.preventDefault(); return false }
    }
    if (ev.type !== 'keydown' || !ev.ctrlKey || !ev.shiftKey) return true
    const k = ev.code === 'KeyC' ? 'c' : ev.code === 'KeyV' ? 'v' : '' // physical keys: any layout
    if (k === 'c') { const s = term.getSelection(); if (s) navigator.clipboard.writeText(s); return false }
    if (k === 'v') { navigator.clipboard.readText().then((t) => t && term.paste(t)); return false }
    return true
  })
  const e: Entry = { term, fit, el, attached: false, disposed: false, gl: null }
  pool.set(addr, e)
  return e
}

/** Put terminal `addr` into `host` (opening it the first time). */
export function mount(addr: string, host: HTMLElement): Entry {
  const e = pool.get(addr) ?? create(addr)
  host.appendChild(e.el)
  if (!e.term.element) {
    e.term.open(e.el)
    setRenderer(e, getPrefs().termRenderer)
  }
  fitNow(addr)
  attach(addr, e)
  return e
}

function termOptions(p: Prefs) {
  return {
    // Braille first (only U+2800–28FF, see styles.css), then the chosen font, then Nerd Font
    // icons and powerline (kitty bundles them; here a system Nerd Font), then colour emoji.
    // Without these, those characters fall to whatever font Chromium finds.
    fontFamily: `'Herdview Braille', '${p.termFont}', 'Symbols Nerd Font Mono', '0xProto Nerd Font Mono', 'JetBrainsMono Nerd Font Mono', 'Noto Color Emoji', monospace`,
    // An icon or symbol drawn wider than its cell is scaled into it instead of spilling over.
    rescaleOverlappingGlyphs: true,
    fontSize: termPx(p),
    lineHeight: p.termLineHeight,
    fontWeight: p.termWeight as 'normal',
    fontWeightBold: '700' as const,
    cursorStyle: p.cursorStyle,
    cursorBlink: p.cursorBlink
  }
}

/**
 * WebGL (default): draws block, box and powerline characters itself, so logos and frames have
 * no seams between cells, and is faster. DOM: the browser's own text, glyphs from the font.
 */
function setRenderer(e: Entry, kind: Prefs['termRenderer']): void {
  if (kind === 'webgl' && !e.gl) {
    try {
      const gl = new WebglAddon()
      gl.onContextLoss(() => { gl.dispose(); e.gl = null })
      e.term.loadAddon(gl)
      e.gl = gl
    } catch { e.gl = null }
  } else if (kind === 'dom' && e.gl) {
    e.gl.dispose()
    e.gl = null
  }
}

// Settings change: every open terminal follows at once.
onPrefs((p) => {
  const opts = termOptions(p)
  for (const [addr, e] of pool) {
    Object.assign(e.term.options, opts)
    if (e.term.element) setRenderer(e, p.termRenderer)
    requestAnimationFrame(() => fitNow(addr))
  }
})

/**
 * While a column is dragged, terminals keep their size (refitting each frame makes every
 * TUI redraw and the drag stutter); they fit once when it ends.
 */
let resizing = false
export function setResizing(on: boolean): void {
  resizing = on
  if (!on) for (const addr of pool.keys()) requestAnimationFrame(() => fitNow(addr))
}

export function fitNow(addr: string): void {
  if (resizing) return
  const e = pool.get(addr)
  if (!e || !e.el.isConnected || !e.el.clientWidth) return
  const d = e.fit.proposeDimensions()
  if (d && (d.cols !== e.term.cols || d.rows !== e.term.rows)) e.fit.fit()
}

export function focus(addr: string): void {
  pool.get(addr)?.term.focus()
}

/** Forget terminals that are gone from the core. */
export function prune(live: Set<string>): void {
  for (const [addr, e] of pool) {
    if (live.has(addr)) continue
    e.disposed = true
    pool.delete(addr)
    window.wb.pty.close(addr)
    e.term.dispose()
    e.el.remove()
  }
}

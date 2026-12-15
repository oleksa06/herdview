import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'

/**
 * xterm.js instances live outside React, one per core terminal, each with its own
 * `hc attach` viewer in the main process. Switching tabs only moves the element.
 */
interface Entry { term: Terminal; fit: FitAddon; el: HTMLDivElement; attached: boolean; disposed: boolean }
const pool = new Map<string, Entry>()

const THEME = {
  background: '#0E0F11', foreground: '#D8D6D0', cursor: '#E58A62', cursorAccent: '#0E0F11',
  selectionBackground: '#E58A6240',
  black: '#1A1B1F', red: '#E06C75', green: '#8FC27A', yellow: '#E5C062', blue: '#7A9DFF', magenta: '#C792EA', cyan: '#5CC8BE', white: '#B4B2AC',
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
  const term = new Terminal({
    fontFamily: "'JetBrains Mono', 'JetBrainsMono Nerd Font', monospace",
    fontSize: 13,
    lineHeight: 1.15,
    theme: THEME,
    scrollback: 10000,
    allowProposedApi: true,
    cursorBlink: true,
    macOptionIsMeta: true
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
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
  const e: Entry = { term, fit, el, attached: false, disposed: false }
  pool.set(addr, e)
  return e
}

/** Put terminal `addr` into `host` (opening it the first time). */
export function mount(addr: string, host: HTMLElement): Entry {
  const e = pool.get(addr) ?? create(addr)
  host.appendChild(e.el)
  if (!e.term.element) {
    e.term.open(e.el)
    try {
      const gl = new WebglAddon()
      gl.onContextLoss(() => gl.dispose()) // falls back to the DOM renderer
      e.term.loadAddon(gl)
    } catch { /* no WebGL: DOM renderer */ }
  }
  fitNow(addr)
  attach(addr, e)
  return e
}

export function fitNow(addr: string): void {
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

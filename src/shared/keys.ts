/**
 * App-wide keys, Herdr's defaults (~/.config/herdr-app/keys.json) plus panel toggles.
 * Matched by physical key (KeyboardEvent.code), so they work on any layout (e.g. Russian).
 * They win over the terminal and over browser pages, as in Herdr.
 */
export const GLOBAL_KEYS: Record<string, string> = {
  'ctrl-shift-p': 'app.palette',
  'ctrl-,': 'app.settings',
  'ctrl-shift-t': 'tab.new',
  'ctrl-shift-n': 'space.new',
  'ctrl-shift-o': 'pane.split:right',
  'ctrl-shift-w': 'tab.close',
  'ctrl-shift-x': 'pane.close',
  'ctrl-shift-b': 'layout.toggle:sidebar',
  'alt-shift-b': 'panel.toggle:browser',
  'alt-shift-f': 'panel.toggle:files',
  'alt-shift-g': 'panel.toggle:changes',
  'ctrl-tab': 'tab.next',
  'ctrl-shift-tab': 'tab.prev',
  'ctrl-pagedown': 'tab.next',
  'ctrl-pageup': 'tab.prev',
  'alt-]': 'tab.next',
  'alt-[': 'tab.prev',
  'ctrl-shift-pagedown': 'space.next',
  'ctrl-shift-pageup': 'space.prev',
  'alt-down': 'agent.next',
  'alt-up': 'agent.prev',
  'alt-h': 'pane.go:left',
  'alt-j': 'pane.go:down',
  'alt-k': 'pane.go:up',
  'alt-l': 'pane.go:right',
  'alt-left': 'pane.go:left',
  'alt-right': 'pane.go:right',
  'ctrl-=': 'app.zoom_in',
  'ctrl-shift-=': 'app.zoom_in',
  'ctrl--': 'app.zoom_out',
  'ctrl-0': 'app.zoom_reset',
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`alt-${i + 1}`, `space.select:${i + 1}`])),
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`ctrl-${i + 1}`, `tab.select:${i + 1}`]))
}

const CODE: Record<string, string> = {
  BracketLeft: '[', BracketRight: ']', Slash: '/', Equal: '=', Minus: '-', Comma: ',', Period: '.',
  Tab: 'tab', PageUp: 'pageup', PageDown: 'pagedown', ArrowLeft: 'left', ArrowRight: 'right',
  ArrowUp: 'up', ArrowDown: 'down', Escape: 'escape', Enter: 'enter', Backspace: 'backspace',
  NumpadAdd: '=', NumpadSubtract: '-'
}

/** "ctrl-shift-p" from a key event (DOM KeyboardEvent or Electron's Input). */
export function keyName(e: { code: string; ctrlKey?: boolean; control?: boolean; shiftKey?: boolean; shift?: boolean; altKey?: boolean; alt?: boolean; metaKey?: boolean; meta?: boolean }): string {
  const code = e.code ?? ''
  const base = code.startsWith('Key') ? code.slice(3).toLowerCase()
    : code.startsWith('Digit') ? code.slice(5)
    : /^F\d+$/.test(code) ? code.toLowerCase()
    : CODE[code] ?? code.toLowerCase()
  const mods = [
    (e.ctrlKey ?? e.control) || (e.metaKey ?? e.meta) ? 'ctrl' : '',
    (e.altKey ?? e.alt) ? 'alt' : '',
    (e.shiftKey ?? e.shift) ? 'shift' : ''
  ].filter(Boolean)
  return [...mods, base].join('-')
}

/** How a key looks in menus: "Ctrl+Shift+P". */
export function keyLabel(command: string): string | null {
  const k = Object.entries(GLOBAL_KEYS).find(([, c]) => c === command)?.[0]
  if (!k) return null
  // "ctrl--" is Ctrl and the minus key: the last dash there is the key itself.
  const parts = k.endsWith('--') ? [...k.slice(0, -2).split('-'), '-'] : k.split('-')
  return parts.map((p) => (p.length <= 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join('+')
}

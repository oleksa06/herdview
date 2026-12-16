/**
 * The agent's mouse, drawn over the page it works in: an arrow with the agent's name that
 * shows while the agent works in the tab, glides to where it points, rings where it
 * clicks, and fades when the agent stops (main decides when: see Tabs). It
 * lives in a world of its own (the page's scripts can't see or touch it), in a closed
 * shadow root marked aria-hidden (so agents' page snapshots leave it out), and lets every
 * click through.
 */
export const CURSOR_WORLD = 1042

/**
 * `show`: appear where it last was (x, y null: not moved yet — mid-page), `fade`: go away
 * slowly, `hide`: at once (before a screenshot); anything else is a mouse event at x, y.
 */
export interface CursorEvent { type: string; x: number | null; y: number | null; label: string; color: string }

/** The script to run in the page's cursor world for one event. */
export function cursorScript(e: CursorEvent | { type: 'hide' | 'fade' }): string {
  return `(${draw})(${JSON.stringify(e)})`
}

const draw = `function (e) {
  var H = window.__herdviewCursor
  if (!H) {
    var host = document.createElement('herdview-cursor')
    host.setAttribute('aria-hidden', 'true')
    host.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:0;height:0;overflow:visible;z-index:2147483647;pointer-events:none'
    var root = host.attachShadow({ mode: 'closed' })
    root.innerHTML = '<style>' +
      '.c{position:fixed;left:0;top:0;opacity:0;transition:opacity .25s;will-change:transform}' +
      '.c.move{transition:transform .35s cubic-bezier(.2,.8,.2,1),opacity .25s}' +
      '.c svg{display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}' +
      '.l{position:absolute;left:16px;top:20px;padding:2px 7px;border-radius:6px;font:600 11px/16px system-ui,sans-serif;color:#111;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.35)}' +
      '.l::before{content:"";display:inline-block;width:6px;height:6px;margin:0 5px 1px 0;border-radius:50%;background:#111;animation:hv-busy 1.2s ease-in-out infinite}' +
      '@keyframes hv-busy{50%{opacity:.25}}' +
      '.r{position:fixed;left:0;top:0;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;border:2px solid;opacity:0}' +
      '.r.on{animation:hv-ring .5s ease-out}' +
      '@keyframes hv-ring{from{opacity:.9;transform:var(--at) scale(.3)}to{opacity:0;transform:var(--at) scale(1.4)}}' +
      '</style>' +
      '<div class="r"></div><div class="c"><svg width="20" height="22" viewBox="0 0 20 22">' +
      '<path d="M2 1.5 L2 18 L6.4 13.9 L9.3 20.4 L12.4 19 L9.6 12.6 L15.6 12.4 Z" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>' +
      '</svg><span class="l"></span></div>'
    H = window.__herdviewCursor = { host: host, c: root.querySelector('.c'), p: root.querySelector('path'), l: root.querySelector('.l'), r: root.querySelector('.r'), shown: false }
  }
  if (!H.host.isConnected) (document.documentElement || document).appendChild(H.host)
  if (e.type === 'fade') { H.c.classList.remove('move'); H.c.style.opacity = '0'; H.shown = false; return }
  if (e.type === 'hide') {
    H.c.classList.remove('move'); H.c.style.transition = 'none'; H.c.style.opacity = '0'; H.shown = false
    H.r.classList.remove('on')
    void H.c.offsetWidth; H.c.style.transition = ''
    return
  }
  H.p.setAttribute('fill', e.color); H.l.style.background = e.color; H.l.textContent = e.label
  H.r.style.borderColor = e.color
  var x = e.x == null ? Math.round(innerWidth * 0.5) : e.x
  var y = e.y == null ? Math.round(innerHeight * 0.4) : e.y
  var at = 'translate(' + x + 'px,' + y + 'px)'
  if (!H.shown) { H.c.classList.remove('move'); void H.c.offsetWidth }
  H.c.style.transform = at
  H.c.style.opacity = '1'
  if (H.shown) H.c.classList.add('move')
  H.shown = true
  if (e.type === 'mousePressed') {
    H.r.style.setProperty('--at', at)
    H.r.classList.remove('on'); void H.r.offsetWidth; H.r.classList.add('on')
  }
}`

import { useEffect, useState } from 'react'
import type { Prefs } from '../shared/types'
import { setPrefs, usePrefs } from './prefs'
import { chime } from './notify'

const RECOMMENDED_SCALE = 1.15

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-label">{label}{hint && <span>{hint}</span>}</div>
      <div className="set-ctl">{children}</div>
    </div>
  )
}

function Slider({ value, min, max, step, onChange, format, mark }: {
  value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string; mark?: number
}) {
  return (
    <div className="set-slider">
      <div className="set-track">
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
        {mark != null && <i className="set-mark" style={{ left: `${((mark - min) / (max - min)) * 100}%` }} title="recommended" />}
      </div>
      <span className="set-val">{format(value)}</span>
    </div>
  )
}

function Choice<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="set-choice">
      {options.map(([v, l]) => <button key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  )
}

/** Domains as one comma-separated line, saved when the field is left or Enter is pressed. */
function AllowList({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join(', '))
  useEffect(() => setText(value.join(', ')), [value.join(',')])
  const save = () => onChange(text.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean))
  return <input className="set-input" placeholder="youtube.com, example.org" value={text} spellCheck={false}
    onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <button className={`set-toggle ${value ? 'on' : ''}`} onClick={() => onChange(!value)}><i /></button>
}

function FontSelect({ value, fonts, onChange }: { value: string; fonts: string[]; onChange: (v: string) => void }) {
  const list = fonts.includes(value) ? fonts : [value, ...fonts]
  return (
    <select className="set-select" value={value} onChange={(e) => onChange(e.target.value)} style={{ fontFamily: `'${value}'` }}>
      {list.map((f) => <option key={f} value={f}>{f}</option>)}
    </select>
  )
}

/** Settings (Ctrl+,): everything applies at once and is remembered. */
export default function Settings({ onClose }: { onClose: () => void }) {
  const p = usePrefs()
  const [fonts, setFonts] = useState<{ all: string[]; mono: string[] }>({ all: [], mono: [] })
  const [sys, setSys] = useState<Prefs | null>(null)
  const [found, setFound] = useState<string[] | null>(null)
  useEffect(() => {
    window.wb.prefs.fonts().then(setFonts)
    window.wb.prefs.defaults().then(setSys)
    window.wb.hc.agents().then((c) => setFound(c.filter((x) => x.kind === 'agent').map((x) => x.label))).catch(() => setFound([]))
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const set = (patch: Partial<Prefs>) => setPrefs(patch)
  const fromSys = (k: keyof Prefs) => (sys && sys[k] === p[k] ? 'from your system' : undefined)

  return (
    <div className="pal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="set">
        <div className="set-head">
          <span>Settings</span>
          <button className="pbtn" onClick={onClose} title="Close (Esc)">✕</button>
        </div>
        <div className="set-body">
          <section>
            <h3>Interface</h3>
            <Row label="Scale" hint="recommended for your 27″ 2560×1440 screen: 115%">
              <Slider value={p.uiScale} min={0.8} max={1.6} step={0.05} mark={RECOMMENDED_SCALE}
                onChange={(v) => set({ uiScale: v })} format={(v) => `${Math.round(v * 100)}%`} />
            </Row>
            <Row label="Interface font" hint={fromSys('uiFont')}>
              <FontSelect value={p.uiFont} fonts={fonts.all} onChange={(v) => set({ uiFont: v })} />
            </Row>
            <Row label="Label font" hint="monospace for labels and the status bar">
              <FontSelect value={p.monoFont} fonts={fonts.mono} onChange={(v) => set({ monoFont: v })} />
            </Row>
          </section>

          <section>
            <h3>Terminal</h3>
            <Row label="Font" hint={fromSys('termFont') && 'same as kitty'}>
              <FontSelect value={p.termFont} fonts={fonts.mono} onChange={(v) => set({ termFont: v })} />
            </Row>
            <Row label="Size" hint={fromSys('termSize') ? 'same as kitty' : 'points, like kitty: not affected by Scale'}>
              <Slider value={p.termSize} min={8} max={20} step={0.5} mark={sys?.termSize}
                onChange={(v) => set({ termSize: v })} format={(v) => `${v} pt`} />
            </Row>
            <Row label="Line height">
              <Slider value={p.termLineHeight} min={1} max={1.6} step={0.05}
                onChange={(v) => set({ termLineHeight: v })} format={(v) => v.toFixed(2)} />
            </Row>
            <Row label="Weight">
              <Choice value={p.termWeight} onChange={(v) => set({ termWeight: v })}
                options={[['normal', 'Regular'], ['500', 'Medium'], ['600', 'Semibold']]} />
            </Row>
            <Row label="Text rendering" hint="GPU draws blocks and frames seamlessly and is faster; Crisp uses the system's text">
              <Choice value={p.termRenderer} onChange={(v) => set({ termRenderer: v })}
                options={[['webgl', 'GPU'], ['dom', 'Crisp']]} />
            </Row>
            <Row label="Cursor">
              <Choice value={p.cursorStyle} onChange={(v) => set({ cursorStyle: v })}
                options={[['block', 'Block'], ['bar', 'Bar'], ['underline', 'Underline']]} />
              <span className="set-inline">blink <Toggle value={p.cursorBlink} onChange={(v) => set({ cursorBlink: v })} /></span>
            </Row>
            <Row label="Shell for new terminals" hint={fromSys('shell') && 'your login shell'}>
              <input className="set-input" value={p.shell} spellCheck={false}
                onChange={(e) => set({ shell: e.target.value })} />
            </Row>
          </section>

          <section>
            <h3>Browser</h3>
            <Row label="Search engine" hint="for text typed in the address bar">
              <Choice value={p.searchEngine} onChange={(v) => set({ searchEngine: v })}
                options={[['google', 'Google'], ['duckduckgo', 'DuckDuckGo'], ['kagi', 'Kagi'], ['startpage', 'Startpage'], ['bing', 'Bing']]} />
            </Row>
            <Row label="Block ads and trackers" hint="Ghostery's engine with uBlock Origin and EasyList filters">
              <Toggle value={p.adblock} onChange={(v) => set({ adblock: v })} />
            </Row>
            <Row label="Allow ads on" hint="sites that break or that you want to support, comma-separated">
              <AllowList value={p.adblockAllow} onChange={(v) => set({ adblockAllow: v })} />
            </Row>
          </section>

          <section>
            <h3>Notifications</h3>
            <Row label="When an agent finishes" hint="unless you are in that session">
              <Toggle value={p.notifyDone} onChange={(v) => set({ notifyDone: v })} />
            </Row>
            <Row label="When an agent needs you" hint="a question, a permission — unless you are in that session">
              <Toggle value={p.notifyBlocked} onChange={(v) => set({ notifyBlocked: v })} />
            </Row>
            <Row label="Sound">
              <Toggle value={p.notifySound} onChange={(v) => set({ notifySound: v })} />
              <Slider value={p.notifyVolume} min={0} max={1} step={0.05}
                onChange={(v) => set({ notifyVolume: v })} format={(v) => `${Math.round(v * 100)}%`} />
              <button className="set-reset" onClick={() => chime('done', p.notifyVolume)}>▶ done</button>
              <button className="set-reset" onClick={() => chime('blocked', p.notifyVolume)}>▶ needs you</button>
            </Row>
            <Row label="System notifications" hint="shown by your desktop; click one to go to the session">
              <Toggle value={p.notifyDesktop} onChange={(v) => set({ notifyDesktop: v })} />
            </Row>
          </section>

          <section>
            <h3>Agents</h3>
            <Row label="Show the agent's cursor" hint="an arrow with its name where an agent points and clicks in the browser">
              <Toggle value={p.agentCursor} onChange={(v) => set({ agentCursor: v })} />
            </Row>
            <Row label="Found on this computer" hint="the + menu shows what is installed; it updates by itself">
              <span className="set-found">{found === null ? 'looking…' : found.length ? found.join(' · ') : 'none of the known agents'}</span>
            </Row>
            <Row label="Your commands" hint="added to the + menu; they run in your shell">
              <div className="set-custom">
                {p.customAgents.map((c, i) => (
                  <div key={i} className="set-custom-row">
                    <input className="set-input" placeholder="Name" value={c.label} spellCheck={false}
                      onChange={(e) => set({ customAgents: p.customAgents.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                    <input className="set-input" placeholder="command, e.g. aider --model sonnet" value={c.command} spellCheck={false}
                      onChange={(e) => set({ customAgents: p.customAgents.map((x, j) => (j === i ? { ...x, command: e.target.value } : x)) })} />
                    <button className="pbtn" title="Remove" onClick={() => set({ customAgents: p.customAgents.filter((_, j) => j !== i) })}>✕</button>
                  </div>
                ))}
                <button className="set-reset" onClick={() => set({ customAgents: [...p.customAgents, { label: '', command: '' }] })}>+ Add command</button>
              </div>
            </Row>
            <Row label="“Working in this tab” bar" hint="under a page while an agent acts in it">
              <Toggle value={p.agentBanner} onChange={(v) => set({ agentBanner: v })} />
            </Row>
            <Row label="Ask before closing an agent">
              <Toggle value={p.confirmCloseAgents} onChange={(v) => set({ confirmCloseAgents: v })} />
            </Row>
          </section>
        </div>
        <div className="set-foot">
          <button className="set-reset" onClick={() => window.wb.prefs.reset()}>Reset to system defaults</button>
          <span>Saved automatically</span>
        </div>
      </div>
    </div>
  )
}

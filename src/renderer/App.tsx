import { useEffect, useState } from 'react'
import Sidebar from './Sidebar'
import Terminal from './Terminal'
import Browser from './Browser'
import StatusBar from './StatusBar'

type RightPanel = 'files' | 'changes' | 'browser' | null

export default function App() {
  // Which right-hand panel is open (or none) survives restarts.
  const [panel, setPanel] = useState<RightPanel>(() => {
    const saved = window.wb.settings.get('panel') as RightPanel | 'none' | null
    return saved === null ? 'browser' : saved === 'none' ? null : saved
  })
  useEffect(() => void window.wb.settings.set('panel', panel ?? 'none'), [panel])
  const toggle = (p: Exclude<RightPanel, null>) => setPanel((cur) => (cur === p ? null : p))

  return (
    <div className="app">
      <header className="topbar">
        <span className="appname">workbench</span>
        <div className="spacer" />
        <button className={`ttab ${panel === 'files' ? 'on' : ''}`} disabled title="Пока нет">Files</button>
        <button className={`ttab ${panel === 'changes' ? 'on' : ''}`} disabled title="Пока нет">Changes</button>
        <button className={`ttab ${panel === 'browser' ? 'on' : ''}`} onClick={() => toggle('browser')}>Browser</button>
      </header>
      <div className="cols">
        <Sidebar />
        <Terminal />
        {panel === 'browser' && <Browser />}
      </div>
      <StatusBar />
    </div>
  )
}

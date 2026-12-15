import type { HcState } from '../shared/types'
import { agentCount } from './model'

export default function StatusBar({ st }: { st: HcState }) {
  return (
    <footer className="sbar">
      <span>ЭТОТ КОМПЬЮТЕР</span>
      <span>АГЕНТЫ <b className="sv">{st.connected ? agentCount(st) : '–'}</b></span>
      <div className="sgap" />
      <span>CTRL⇧P КОМАНДЫ</span>
    </footer>
  )
}

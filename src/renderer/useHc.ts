import { useEffect, useState } from 'react'
import type { HcState } from '../shared/types'

const EMPTY: HcState = { connected: false, error: null, home: '', spaces: [], terminals: {} }

/** Live herdr-core picture from the main process. */
export function useHc(): HcState {
  const [st, setSt] = useState<HcState>(EMPTY)
  useEffect(() => {
    let alive = true
    window.wb.hc.state().then((s) => alive && setSt(s))
    const off = window.wb.hc.onState(setSt)
    return () => { alive = false; off() }
  }, [])
  return st
}

/** Re-render on a timer (for "5м ago" style labels). */
export function useNow(ms = 30000): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

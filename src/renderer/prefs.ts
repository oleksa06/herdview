import { useEffect, useState } from 'react'
import type { Prefs } from '../shared/types'

/** Current settings, shared by the whole window; changes arrive from the main process. */
let current: Prefs = window.wb.prefs.get()
const subs = new Set<(p: Prefs) => void>()
window.wb.prefs.on((p) => { current = p; for (const f of subs) f(p) })

export const getPrefs = () => current
export function onPrefs(f: (p: Prefs) => void): () => void { subs.add(f); return () => subs.delete(f) }
export function usePrefs(): Prefs {
  const [p, setP] = useState(current)
  useEffect(() => onPrefs(setP), [])
  return p
}
export const setPrefs = (patch: Partial<Prefs>) => window.wb.prefs.set(patch)

/** Terminal font size in CSS px: points like kitty (×4/3), undoing the UI scale so it stays put. */
export const termPx = (p: Prefs) => Math.round(((p.termSize * 4) / 3 / p.uiScale) * 100) / 100

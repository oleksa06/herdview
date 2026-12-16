import { app, webContents, type Session } from 'electron'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ElectronBlocker } from '@ghostery/adblocker-electron'
import { prefs } from './prefs'

/**
 * Ads and trackers blocked in the browser panel with Ghostery's engine (the one in their
 * extension; uBlock Origin / EasyList filters): requests are cut before they leave, and
 * empty ad slots are hidden on the page. The filters are Ghostery's prebuilt "ads and
 * tracking" set, kept on disk and fetched again when older than a few days. Sites in
 * Settings → Browser → "Allow ads on" are left alone.
 */
const CACHE = () => join(app.getPath('userData'), 'adblock-engine.bin')
const MAX_AGE = 3 * 24 * 3600_000

let blocker: ElectronBlocker | null = null
let loading: Promise<ElectronBlocker | null> | null = null

async function fresh(): Promise<ElectronBlocker> {
  const b = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch)
  await writeFile(CACHE(), b.serialize()).catch(() => {})
  return b
}

/** The engine from disk (refreshed in the background when old), else from the network. */
async function load(): Promise<ElectronBlocker | null> {
  try {
    const [bytes, info] = await Promise.all([readFile(CACHE()), stat(CACHE())])
    const b = ElectronBlocker.deserialize(new Uint8Array(bytes)) as ElectronBlocker
    if (Date.now() - info.mtimeMs > MAX_AGE) {
      fresh().then((nb) => { const was = !!blocker && enabledIn; if (was) swap(nb) }).catch(() => {})
    }
    return b
  } catch {
    return fresh().catch((e) => { console.error('[wb] adblock: no filters:', e.message); return null })
  }
}

/** The address of the page a request or a frame belongs to (its tab's), for the allow list. */
function pageHost(wcId: number | undefined): string {
  const wc = wcId != null ? webContents.fromId(wcId) : undefined
  try { return wc ? new URL(wc.getURL()).hostname : '' } catch { return '' }
}

function allowed(host: string): boolean {
  if (!host) return false
  return prefs().adblockAllow.some((d) => {
    const s = d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '')
    return !!s && (host === s || host.endsWith('.' + s))
  })
}

/** Let the allow list through before the engine sees a request or a page. */
function wrap(b: ElectronBlocker): ElectronBlocker {
  const beforeRequest = b.onBeforeRequest
  const headers = b.onHeadersReceived
  const cosmetic = b.onInjectCosmeticFilters
  b.onBeforeRequest = (d, cb) => (allowed(pageHost(d.webContentsId)) ? cb({}) : beforeRequest(d, cb))
  b.onHeadersReceived = (d, cb) => (allowed(pageHost(d.webContentsId)) ? cb({}) : headers(d, cb))
  b.onInjectCosmeticFilters = async (e, url, msg) => (allowed(pageHost(e.sender.id)) ? undefined : cosmetic(e, url, msg))
  return b
}

let ses: Session | null = null
let enabledIn = false

function swap(nb: ElectronBlocker): void {
  if (!ses) return
  if (blocker && enabledIn) blocker.disableBlockingInSession(ses)
  blocker = wrap(nb)
  blocker.enableBlockingInSession(ses)
  enabledIn = true
}

/** Turn blocking on or off in the browser's session, as Settings say. */
export async function applyAdblock(s: Session): Promise<void> {
  ses = s
  const want = prefs().adblock
  if (!want) {
    if (blocker && enabledIn) { blocker.disableBlockingInSession(s); enabledIn = false }
    return
  }
  if (enabledIn) return
  if (!blocker) {
    loading ??= load()
    const b = await loading
    loading = null
    if (!b) return
    blocker = wrap(b)
  }
  if (!prefs().adblock || enabledIn) return
  blocker.enableBlockingInSession(s)
  enabledIn = true
}

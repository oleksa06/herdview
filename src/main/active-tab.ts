import http from 'node:http'
import type { Tabs } from './tabs'

/**
 * What the user is looking at, for agents: 127.0.0.1:9223.
 *   GET /active → the tab shown in the panel (or last shown, with `panel: false`)
 *   GET /tabs   → every tab
 * Target ids match the CDP ones on :9222, so an agent can pick the user's tab.
 */
export function serveActiveTab(tabs: Tabs, port: number): Promise<void> {
  const server = http.createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=UTF-8' })
      res.end(JSON.stringify(body, null, 2) + '\n')
    }
    try {
      const path = new URL(req.url ?? '/', 'http://x').pathname.replace(/\/$/, '')
      const st = tabs.state()
      const info = async (t: (typeof st.tabs)[number]) => ({
        targetId: await tabs.targetOf(t.id).catch(() => null),
        url: t.url,
        title: t.title,
        active: t.id === st.active,
        loading: t.loading,
        agent: t.agent
      })
      if (path === '/active') {
        const t = st.tabs.find((x) => x.id === st.active)
        if (!t) return send(404, { error: 'no tab' })
        return send(200, { ...(await info(t)), panel: tabs.panelVisible() })
      }
      if (path === '/tabs') return send(200, await Promise.all(st.tabs.map(info)))
      send(404, { error: 'unknown path', paths: ['/active', '/tabs'] })
    } catch (e) {
      send(500, { error: String(e) })
    }
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve())
  })
}

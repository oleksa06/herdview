# Herdview: you share a browser with the user

<!-- Claude Code reads this as CLAUDE.md; Codex and pi read AGENTS.md. Same text. -->

**Applies only inside Herdview.** Before using the browser, run `hv active`; if it fails
("Herdview is not running"), you are not in Herdview: ignore everything below.

You run in a terminal of **Herdview**: the user sees your terminal and, beside it, a real
browser (Chromium). You and the user use the **same** browser at the same time. The user may
click in it whenever they like; nothing is locked. Don't fight them for a page.

## The browser

- CDP endpoint: `http://127.0.0.1:9222` (you only see the browser tabs, not the app).
- With **agent-browser** (CLI), always pass `--cdp 9222 --session "$HC_TERMINAL_ID"`
  (your own session, so the user sees that it's you working in the tab):
  `agent-browser --cdp 9222 --session "$HC_TERMINAL_ID" open <url>`, then `snapshot -i`,
  `click @e2`, `fill @e3 "text"` with the same two flags. Snapshot again after every
  navigation. `tab` lists tabs.
- With the **browser** MCP tools (Playwright), just use them: they are already on this browser.
- `close` only lets go of the browser; the user's browser stays open.

## What the user is looking at

`hv active` prints the URL, title and CDP target id of the tab shown
in the user's panel; `hv tabs` lists all tabs (`*` = shown). "This page", "here", "the open
tab" mean that tab. Prefer a **new tab** for your own browsing unless asked to use the user's.

Use as many tabs as the task needs: open several, switch between them, close the ones you
opened when done. The user's panel follows you: the tab you bring to front (Playwright
`browser_tabs` select, agent-browser `tab <id>`) is the one they see, and your mouse shows
there as a cursor with your name.

## Other agents

Start helpers with `hc run --bg <agent>` (e.g. `hc run --bg claude`, `hc run --bg pi`); the
user sees them in the sidebar. No other orchestration exists or is needed.

## When you need the user

CAPTCHA, log-in, 2FA, payment, sending a message, anything irreversible: stop, say so plainly
in your terminal (what, and on which tab), and wait for the user. Never type passwords.

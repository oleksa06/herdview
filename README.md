<p align="center">
  <img src="assets/icons/herdview-terminal-256.png" width="128" height="128" alt="Herdview icon">
</p>

<h1 align="center">Herdview</h1>

<p align="center">
  <b>Your coding agents' terminals, side by side with a real browser you share with them.</b>
</p>

<p align="center">
  <a href="https://github.com/oleksa06/herdview/releases/latest"><img src="https://img.shields.io/github/v/release/oleksa06/herdview?include_prereleases&label=release&color=E58A62" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/status-beta-E8C468" alt="Status: beta">
  <img src="https://img.shields.io/badge/platform-Linux-5CC8BE" alt="Platform: Linux">
  <img src="https://img.shields.io/badge/built%20with-Electron-8EA6F2" alt="Built with Electron">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-B9A6FF" alt="License: GPL-3.0"></a>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#features">Features</a> ·
  <a href="#connect-your-agents">Connect your agents</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#roadmap">Roadmap</a>
</p>

---

Herdview is a desktop app for working with terminal coding agents — **Claude Code**, **Codex**,
**pi**, **OpenCode**, **Gemini** and more. On the left, your spaces, tabs and agents. In the middle,
their live terminals. On the right, a real Chromium browser that **you and your agents use
together**: they open tabs, click and type in it, and you watch, take over, or help them out.

Terminals run in [herdr-core](https://herdr.dev) (`hc`), so they keep running when you close the
window. Herdview is a client: open it again and everything is where you left it.

> [!NOTE]
> Herdview is in **beta**. It is used every day, but expect rough edges and changes.

## Features

- **Spaces, tabs and splits** — terminals grouped the way you work, with each agent's state at a
  glance: working, needs you, done.
- **A browser you share with your agents** — agents drive it over CDP (Playwright MCP or
  agent-browser), in their own tabs or yours. Nothing is locked: click in it whenever you like.
- **See what agents do** — the panel follows the tab an agent works in, and its mouse shows as a
  cursor with its name.
- **Calls you when a page needs a person** — Cloudflare checks, CAPTCHAs: the tab comes forward,
  a banner says what to do, and you get a notification. Agents never try to get past them.
- **Ads and trackers blocked** — Ghostery's engine with uBlock Origin and EasyList filters, built in.
- **Notifications that respect focus** — a sound and a system notification when an agent finishes
  or asks something, only when you're not already looking at it.
- **Usage at a glance** — Claude and Codex limits, local model speed and context in the status bar.
- **Files and Changes panels** — browse the project and review the agent's diff without leaving
  the app.
- **Finds your agents by itself** — the `+` menu lists the agents installed on your system,
  your `hc` templates and your own commands.
- **A real terminal** — xterm.js on the GPU, Nerd Font icons, emoji and Braille art drawn right.

## Install

### Requirements

- Linux, x86_64 (Wayland or X11)
- [herdr-core](https://herdr.dev) — the `hc` command that keeps terminals alive:

  ```bash
  curl -fsSL https://releases.herdr.dev/core/install.sh | sh
  ```

- At least one coding agent, e.g. [Claude Code](https://claude.com/claude-code), Codex or pi

### AppImage

Download `Herdview-<version>-x86_64.AppImage` from the
[latest release](https://github.com/oleksa06/herdview/releases/latest), then:

```bash
chmod +x Herdview-*.AppImage
./Herdview-*.AppImage
```

AppImages need FUSE 2. If it doesn't start, install it: `fuse2` on Arch, `libfuse2` (or
`libfuse2t64`) on Debian/Ubuntu, `fuse-libs` on Fedora.

> [!TIP]
> To get Herdview in your app launcher, use [Gear Lever](https://github.com/mijorus/gearlever)
> or [AppImageLauncher](https://github.com/TheAssassin/AppImageLauncher).

## Connect your agents

Agents reach the shared browser at `http://127.0.0.1:9222`. Until the built-in setup screen
lands (see [Roadmap](#roadmap)), connect them once by hand:

**Claude Code** — through Playwright MCP:

```bash
claude mcp add --scope user browser -- npx -y @playwright/mcp@latest --cdp-endpoint http://127.0.0.1:9222
```

**Any agent with a shell** (pi, Codex, …) — through [agent-browser](https://github.com/vercel-labs/agent-browser):

```bash
agent-browser --cdp 9222 --session "$HC_TERMINAL_ID" open https://example.com
```

Then tell your agents about Herdview: point their global instructions at
[`agents/AGENTS.md`](agents/AGENTS.md), for example

```bash
echo '@/path/to/herdview/agents/CLAUDE.md' >> ~/.claude/CLAUDE.md   # Claude Code
ln -s /path/to/herdview/agents/AGENTS.md ~/.pi/agent/AGENTS.md      # pi
```

| Port | What |
| --- | --- |
| `127.0.0.1:9222` | CDP for agents — only the browser's tabs, never the app itself |
| `127.0.0.1:9223` | The tab the user is looking at (`hv active`, `hv tabs`) |

## Keyboard

| Keys | Action |
| --- | --- |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> | Command palette |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd> / <kbd>N</kbd> | New tab / new space |
| <kbd>Ctrl</kbd>+<kbd>Tab</kbd> | Next tab |
| <kbd>Alt</kbd>+<kbd>↓</kbd> | Next agent |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd> / <kbd>F</kbd> / <kbd>G</kbd> | Browser / Files / Changes panel |
| <kbd>Ctrl</kbd>+<kbd>,</kbd> | Settings |

## Build from source

You need **Node.js 22+** with **npm**, **git**, and a C++ toolchain for `node-pty`
(`python3`, `make`, `gcc`/`g++` — on Arch `base-devel`, on Debian/Ubuntu `build-essential`).

```bash
git clone https://github.com/oleksa06/herdview.git
cd herdview
npm install          # also fetches Electron and builds node-pty for it
npm run dev          # run with hot reload
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Development mode with hot reload |
| `npm run build` | Build into `out/` |
| `npm start` | Run the built app |
| `npm run typecheck` | Type-check everything |
| `npm run dist` | Package the AppImage into `dist/` |

<details>
<summary>Project layout</summary>

```
src/main/       Electron main process: herdr-core client, browser tabs, CDP proxy, ad blocking
src/preload/    The bridge between the window and the main process
src/renderer/   The interface (React): sidebar, terminals, browser panel, settings
src/shared/     Types shared by both sides
agents/         Instructions for agents running inside Herdview
bin/            `herdview` launcher and the `hv` CLI
```

</details>

## Roadmap

Herdview is in beta. Planned, roughly in this order:

- [ ] **Agent setup screen** — connect installed agents to the browser in one click, no manual config
- [ ] **Layouts** — split down, drag split borders, rename spaces and tabs, reorder spaces
- [ ] **Remote machines** — spaces and agents on other computers over SSH
- [ ] **Updates** — self-update, and a newer Chromium as Electron releases it
- [ ] **Themes and mods**
- [ ] **macOS / Windows** — later

## Acknowledgements

Herdview stands on [herdr](https://herdr.dev), [Electron](https://www.electronjs.org),
[xterm.js](https://xtermjs.org), [Playwright MCP](https://github.com/microsoft/playwright-mcp),
[agent-browser](https://github.com/vercel-labs/agent-browser) and
[Ghostery's adblocker](https://github.com/ghostery/adblocker).

## License

Herdview is free software: you can redistribute it and/or modify it under the terms of the
[GNU General Public License v3.0](LICENSE) or (at your option) any later version.
Changed versions you share must stay open source under the same license.

© oleksa06

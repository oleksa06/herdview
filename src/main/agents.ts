import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { basename, join } from 'node:path'
import type { AgentChoice } from '../shared/types'
import { userInfo } from 'node:os'
import { getSetting } from './settings'

/**
 * Terminal coding agents Herdview knows how to start. One shows in the "+" menu only while
 * its command is installed (found in the login shell's PATH), so removing a tool removes it
 * and installing one adds it. Commands follow Herdr's own list.
 */
interface Known { key: string; label: string; argv: string[]; bins?: string[] }
const KNOWN: Known[] = [
  { key: 'claude', label: 'Claude Code', argv: ['claude'] },
  { key: 'codex', label: 'Codex', argv: ['codex', '--no-daemon'] },
  { key: 'pi', label: 'pi', argv: ['pi'] },
  { key: 'opencode', label: 'OpenCode', argv: ['opencode'] },
  { key: 'gemini', label: 'Gemini', argv: ['gemini'] },
  { key: 'antigravity', label: 'Antigravity', argv: ['agy'] },
  { key: 'cursor', label: 'Cursor', argv: ['cursor-agent'] },
  { key: 'copilot', label: 'Copilot', argv: ['copilot'] },
  { key: 'amp', label: 'Amp', argv: ['amp'] },
  { key: 'qwen', label: 'Qwen Code', argv: ['qwen'] },
  { key: 'aider', label: 'Aider', argv: ['aider'] },
  { key: 'goose', label: 'goose', argv: ['goose'] },
  { key: 'crush', label: 'Crush', argv: ['crush'] },
  { key: 'droid', label: 'Droid', argv: ['droid'] },
  { key: 'grok', label: 'Grok', argv: ['grok'] },
  { key: 'kimi', label: 'Kimi', argv: ['kimi'] },
  { key: 'kiro', label: 'Kiro', argv: ['kiro-cli'] },
  { key: 'qoder', label: 'Qoder', argv: ['qodercli'] },
  { key: 'hermes', label: 'Hermes', argv: ['hermes'] },
  { key: 'omp', label: 'oh-my-pi', argv: ['omp'] }
]

/** What runs in an hc terminal, for its cursor in the browser: the agent's name, else the program's. */
export function agentName(t: { status?: { app?: string } | null; foreground?: { name?: string } | null; argv?: string[] } | undefined): string {
  const key = (t?.status?.app || t?.foreground?.name || basename(t?.argv?.[0] ?? '')).replace(/-code$/, '')
  return KNOWN.find((k) => k.key === key || k.argv[0] === key)?.label ?? (key || 'Agent')
}

/**
 * The shell for new terminals: the one chosen in Settings, else the user's login shell
 * (/etc/passwd). Not $SHELL or hc's own default: those are whatever started the app or the core.
 */
export function userShell(): string {
  const chosen = (getSetting('prefs') as { shell?: string } | null)?.shell
  if (chosen) return chosen
  try { return userInfo().shell || process.env.SHELL || '/bin/sh' } catch { return process.env.SHELL || '/bin/sh' }
}

/** The PATH a terminal gets: the login shell's, not the app's (a desktop launch has less). */
let pathCache: { dirs: string[]; at: number } | null = null
function loginPath(): Promise<string[]> {
  if (pathCache && Date.now() - pathCache.at < 60_000) return Promise.resolve(pathCache.dirs)
  return new Promise((resolve) => {
    execFile(userShell(), ['-l', '-c', 'printenv PATH'], { timeout: 5000 }, (err, out) => {
      const dirs = (!err && out.trim() ? out.trim() : process.env.PATH ?? '').split(':').filter(Boolean)
      pathCache = { dirs, at: Date.now() }
      resolve(dirs)
    })
  })
}

function installed(bin: string, dirs: string[]): boolean {
  for (const d of dirs) {
    try { accessSync(join(d, bin), constants.X_OK); return true } catch { /* not here */ }
  }
  return false
}

/** hc templates (`hc templates`): the user's own agent setups. */
function templates(): Promise<{ name: string; description: string; command?: string }[]> {
  return new Promise((resolve) => {
    execFile('hc', ['templates', '--json'], { timeout: 5000 }, (err, out) => {
      try { resolve(err ? [] : JSON.parse(out).templates ?? []) } catch { resolve([]) }
    })
  })
}

/** What the "+" menu offers now: installed agents, hc templates, the user's own commands. */
export async function agentChoices(): Promise<AgentChoice[]> {
  const dirs = await loginPath()
  const out: AgentChoice[] = KNOWN
    .filter((a) => (a.bins ?? [a.argv[0]]).some((b) => installed(b, dirs)))
    .map((a) => ({ key: a.key, label: a.label, kind: 'agent' }))
  // A template whose program isn't installed (its command's first word) can't start: hide it.
  for (const t of await templates()) {
    const bin = t.command?.trim().split(/\s+/)[0]
    if (bin && !installed(basename(bin), bin.includes('/') ? [bin.slice(0, bin.lastIndexOf('/')) || '/'] : dirs)) continue
    out.push({ key: 'template:' + t.name, label: t.name, kind: 'template', hint: t.description })
  }
  const custom = ((getSetting('prefs') as { customAgents?: { label: string; command: string }[] } | null)?.customAgents) ?? []
  custom.forEach((c, i) => { if (c.label && c.command) out.push({ key: 'custom:' + i, label: c.label, kind: 'custom', hint: c.command }) })
  return out
}

/**
 * The command line for a choice. Agents and custom commands run inside the user's shell, so
 * ending them leaves a shell in the tab (as in Herdr); a template runs as hc knows it.
 */
export function argvFor(key: string): string[] {
  const shell = userShell()
  const inShell = (argv: string[]) => basename(shell) === 'fish'
    ? [shell, '-ic', 'command $argv[2..]; exec $argv[1] -i', shell, ...argv]
    : [shell, '-ic', '"$@"; exec "$0" -i', shell, ...argv]
  if (key === 'shell') return [shell]
  if (key.startsWith('template:')) return [key.slice('template:'.length)]
  if (key.startsWith('custom:')) {
    const c = ((getSetting('prefs') as { customAgents?: { command: string }[] } | null)?.customAgents ?? [])[Number(key.slice(7))]
    if (!c?.command) throw new Error('no such command')
    return basename(shell) === 'fish'
      ? [shell, '-ic', `${c.command}; exec ${shell} -i`]
      : [shell, '-ic', `${c.command}; exec "$0" -i`, shell]
  }
  const known = KNOWN.find((a) => a.key === key)
  if (!known) throw new Error(`unknown agent: ${key}`)
  return inShell(known.argv)
}

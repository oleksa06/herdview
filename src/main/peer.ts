import { readdir, readFile, readlink } from 'node:fs/promises'

/**
 * Which herdr-core terminal a local TCP client runs in: find the process owning the
 * client's end of the connection, then its HC_TERMINAL_ID (inherited from the terminal).
 * Linux only (/proc). Null when it isn't inside an hc terminal.
 */
export async function terminalOfPeer(clientPort: number): Promise<string | null> {
  const inode = await socketInode(clientPort)
  if (!inode) return null
  const pid = await pidOfSocket(inode)
  if (!pid) return null
  let p: string | null = pid
  for (let i = 0; p && i < 8; i++) {
    const env = await readFile(`/proc/${p}/environ`, 'utf8').catch(() => '')
    const m = /(?:^|\0)HC_TERMINAL_ID=([^\0]+)/.exec(env)
    if (m) return m[1]
    const st: string = await readFile(`/proc/${p}/stat`, 'utf8').catch(() => '')
    p = st.slice(st.lastIndexOf(')') + 2).split(' ')[1] ?? null
    if (p === '0' || p === '1') break
  }
  return null
}

async function socketInode(port: number): Promise<string | null> {
  const hex = port.toString(16).toUpperCase().padStart(4, '0')
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
    const text = await readFile(f, 'utf8').catch(() => '')
    for (const line of text.split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/)
      if (cols.length > 9 && cols[1].endsWith(':' + hex)) return cols[9]
    }
  }
  return null
}

async function pidOfSocket(inode: string): Promise<string | null> {
  const want = `socket:[${inode}]`
  for (const pid of await readdir('/proc')) {
    if (!/^\d+$/.test(pid) || pid === String(process.pid)) continue
    const fds = await readdir(`/proc/${pid}/fd`).catch(() => [] as string[])
    for (const fd of fds) if ((await readlink(`/proc/${pid}/fd/${fd}`).catch(() => '')) === want) return pid
  }
  return null
}

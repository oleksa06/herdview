import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'

/** One `hc connect` JSON-RPC connection (newline-delimited JSON over stdio). */
export class RpcConn extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams
  private nextId = 1
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  private buf = ''
  closed = false

  constructor() {
    super()
    // Our own process may run inside an hc terminal: don't let the core take it as the caller.
    const env = { ...process.env }
    delete env.HC_TERMINAL_ID
    this.proc = spawn('hc', ['connect'], { env })
    this.proc.stdout.setEncoding('utf8')
    this.proc.stdout.on('data', (d: string) => this.onData(d))
    this.proc.stderr.on('data', (d) => this.emit('stderr', String(d)))
    this.proc.on('error', (e) => this.close(e))
    this.proc.on('exit', (code) => this.close(new Error(`hc connect exited (${code})`)))
  }

  private onData(d: string): void {
    this.buf += d
    let i: number
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i)
      this.buf = this.buf.slice(i + 1)
      if (!line.trim()) continue
      let msg: any
      try { msg = JSON.parse(line) } catch { continue }
      if (msg.id != null && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!
        this.pending.delete(msg.id)
        if (msg.error) p.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)))
        else p.resolve(msg.result)
      } else if (msg.method) {
        this.emit('notification', msg.method, msg.params)
      }
    }
  }

  call<T = any>(method: string, params: object = {}): Promise<T> {
    if (this.closed) return Promise.reject(new Error('hc connection closed'))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  }

  close(err?: Error): void {
    if (this.closed) return
    this.closed = true
    for (const p of this.pending.values()) p.reject(err ?? new Error('closed'))
    this.pending.clear()
    this.proc.kill()
    this.emit('close', err)
  }
}

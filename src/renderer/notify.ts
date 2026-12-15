/**
 * Sounds for agent news, made on the spot with Web Audio (no files): a soft rising
 * two-note chime when an agent is done, a brighter repeated note when it needs you.
 */
let ctx: AudioContext | null = null

function note(at: number, freq: number, len: number, vol: number, type: OscillatorType = 'sine'): void {
  const c = ctx!
  const osc = c.createOscillator(), gain = c.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, at)
  gain.gain.setValueAtTime(0, at)
  gain.gain.linearRampToValueAtTime(vol, at + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, at + len)
  osc.connect(gain).connect(c.destination)
  osc.start(at)
  osc.stop(at + len + 0.02)
  // A quiet octave above gives the chime a little shine.
  const o2 = c.createOscillator(), g2 = c.createGain()
  o2.type = 'sine'
  o2.frequency.setValueAtTime(freq * 2, at)
  g2.gain.setValueAtTime(0, at)
  g2.gain.linearRampToValueAtTime(vol * 0.18, at + 0.01)
  g2.gain.exponentialRampToValueAtTime(0.0001, at + len * 0.6)
  o2.connect(g2).connect(c.destination)
  o2.start(at)
  o2.stop(at + len)
}

export function chime(kind: 'done' | 'blocked', volume: number): void {
  if (volume <= 0) return
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') ctx.resume()
  const t = ctx.currentTime + 0.02
  const v = 0.22 * volume
  if (kind === 'done') {
    note(t, 659.25, 0.45, v)          // E5
    note(t + 0.13, 987.77, 0.7, v)    // B5
  } else {
    note(t, 880, 0.22, v, 'triangle')        // A5
    note(t + 0.2, 880, 0.22, v, 'triangle')
    note(t + 0.4, 1174.66, 0.5, v, 'triangle') // D6
  }
}

export interface Toast { id: number; addr: string; kind: 'done' | 'blocked'; title: string; body: string; detail: string | null; color: string }

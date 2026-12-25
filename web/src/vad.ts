/** Decides from the loudness of 32 ms frames when somebody starts and stops talking. */
export class Vad {
  talking = false
  private floor = 0.004
  private hits = 0
  private quiet = 0
  private loud = 0
  private frames = 0
  private low = 1
  private out = 0
  private echo = 0
  private learnt = 0

  /** Frames of silence since the last word of a real sentence; 0 while he talks. At 14 the turn is over. */
  get still() { return this.talking && this.loud >= 7 ? this.quiet : 0 }

  /** `over`: JARVIS is speaking, so his own echo must not count; it takes a louder and longer voice to cut in.
   *  `out`: how loud the loudspeaker is. How much of it comes back is learnt while he speaks his first words. */
  feed(v: number, over = false, out = 0): 'start' | 'end' | 'drop' | null {
    this.out = Math.max(out, this.out * 0.9)           // the echo comes later than the sound, and fades
    if (over && !this.talking && this.out > 0.01) {
      const back = Math.min(3, v / this.out), fresh = this.learnt < 25
      if (fresh) { this.learnt++; this.echo = Math.max(this.echo, back) } else this.echo += (back - this.echo) * (back > this.echo ? 0.01 : 0.002)
      if (fresh) return null                           // 0.8 s, once in a call
    }
    const gate = Math.max(over ? Math.max(0.03, this.floor * 4) : Math.max(0.012, this.floor * 3), this.out * this.echo * 1.6)
    if (!this.talking) {
      this.hits = v > gate ? this.hits + 1 : Math.max(0, this.hits - 1)
      if (!over) this.floor += (v - this.floor) * (v < this.floor ? 0.2 : 0.02)
      if (this.hits < (over ? 8 : 4)) return null
      this.talking = true; this.loud = this.hits; this.hits = this.quiet = this.frames = 0; this.low = 1
      return 'start'
    }
    this.frames++; this.low = Math.min(this.low, v)
    if (v > gate * 0.6) { this.quiet = 0; this.loud++ } else this.quiet++
    const long = this.frames > 1400                  // 45 s: a fan was switched on, or a very long speech
    if (this.quiet < 14 && !long) return null        // 0.45 s of silence ends a turn; going on after it joins both halves
    if (long) this.floor = Math.max(this.floor, this.low)
    this.talking = false
    return this.loud < 7 ? 'drop' : 'end'            // a click or a cough is no sentence
  }
}

/** 16-bit mono WAV. */
export function wav(frames: Float32Array[], rate: number): ArrayBuffer {
  const n = frames.reduce((s, f) => s + f.length, 0), b = new ArrayBuffer(44 + n * 2), d = new DataView(b)
  const word = (at: number, s: string) => { for (let i = 0; i < s.length; i++) d.setUint8(at + i, s.charCodeAt(i)) }
  word(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); word(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true)
  d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); word(36, 'data'); d.setUint32(40, n * 2, true)
  let at = 44
  for (const f of frames) for (const x of f) { d.setInt16(at, Math.max(-1, Math.min(1, x)) * 32767, true); at += 2 }
  return b
}

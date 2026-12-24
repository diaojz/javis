const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** Is what the microphone heard only JARVIS himself, coming back through the loudspeaker? */
export function echoes(heard: string, said: string): boolean {
  const h = letters(heard), s = letters(said)
  if (h.length < 4) return false                     // "停", "不对": short words are orders, never echo
  let same = 0
  for (let i = 0; i + 1 < h.length; i++) if (s.includes(h.slice(i, i + 2))) same++
  return same / (h.length - 1) >= 0.7
}

/** 16-bit samples from a stream that may be cut in the middle of one. */
export class Pcm {
  private odd: number | null = null
  take(b: Uint8Array): Float32Array<ArrayBuffer> {
    const all = this.odd === null ? b : new Uint8Array([this.odd, ...b])
    this.odd = all.length % 2 ? all[all.length - 1] : null
    const n = all.length >> 1, d = new DataView(all.buffer, all.byteOffset), out = new Float32Array(n)
    for (let i = 0; i < n; i++) out[i] = d.getInt16(i * 2, true) / 32768
    return out
  }
}

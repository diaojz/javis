/** What the self of 2030 says, cut into pieces that know where they come from. Pure. */
export type Kind = 'known' | 'guess' | 'dream' | 'plain'
export interface Piece { text: string; kind: Kind; refs: number[] }
const MARK = /\s*\[(?:(推)\s*)?(\d+(?:\s*[,，、]\s*\d+)*)\]|\s*\[(想)\]/g
/** The mark belongs to the sentence before it; a full stop that follows the mark stays with that sentence. */
export function pieces(s: string): Piece[] {
  const out: Piece[] = []; let at = 0
  for (const m of s.matchAll(MARK)) {
    let text = s.slice(at, m.index); at = m.index + m[0].length
    const stop = /^[。！？，；、]/.exec(s.slice(at)); if (stop) { text += stop[0]; at += 1 }
    // Only the last sentence is what the mark speaks for.
    const cut = Math.max(...['。', '！', '？', '\n'].map(c => text.slice(0, -1).lastIndexOf(c))) + 1
    if (cut > 0 && text.slice(0, cut).trim()) out.push({ text: text.slice(0, cut), kind: 'plain', refs: [] })
    const refs = (m[2] ?? '').split(/\D+/).filter(Boolean).map(Number), last = out.at(-1)
    if (!text.slice(cut).trim() && last) last.refs.push(...refs); else out.push({ text: text.slice(cut), kind: m[3] ? 'dream' : m[1] ? 'guess' : 'known', refs })
  }
  if (s.slice(at).trim()) out.push({ text: s.slice(at), kind: 'plain', refs: [] })
  return out
}
/** Places on the planet: a spiral around what the eye sees first. Every worry keeps its own place for ever. */
export function place(i: number): [number, number, number] {
  const r = Math.min(2.4, 0.17 * Math.sqrt(i + 0.6)), a = i * 2.39996 + 0.9, yaw = -1.2, pitch = 0.42
  const f = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)], s = [Math.cos(yaw), 0, -Math.sin(yaw)]
  const u = [f[1] * s[2] - f[2] * s[1], f[2] * s[0] - f[0] * s[2], f[0] * s[1] - f[1] * s[0]], x = Math.sin(r) * Math.cos(a), y = Math.sin(r) * Math.sin(a), z = Math.cos(r)
  return [0, 1, 2].map(k => f[k] * z + s[k] * x + u[k] * y) as [number, number, number]
}

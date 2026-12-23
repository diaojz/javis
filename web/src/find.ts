/** Pure text helpers for the search panel: where the query's words sit in a memory. */
export interface Piece { s: string; hit: boolean }

export const words = (q: string) => [...new Set(q.trim().split(/[\s,，。、;；!！?？"“”「」]+/).filter(Boolean))].sort((a, b) => b.length - a.length)

/** Cuts `text` into plain and matching pieces, starting near the first match so a clamped card still shows it. */
export function pieces(text: string, q: string, lead = 24): Piece[] {
  const ws = words(q)
  if (!ws.length) return [{ s: text, hit: false }]
  const re = new RegExp(`(${ws.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'giu')
  const first = text.search(re)
  if (first < 0) return [{ s: text, hit: false }]
  const from = first > lead * 2 ? first - lead : 0
  // split() with one capture group alternates plain, match, plain, …
  return ((from ? '…' : '') + text.slice(from)).split(re).map((s, i) => ({ s, hit: i % 2 === 1 })).filter(p => p.s)
}

/** Cut at sentence ends into pieces the server accepts. */
export function pieces(t: string, max = 500): string[] {
  const out: string[] = []
  for (const s of t.match(/[^。！？!?\n]+[。！？!?\n]*|[。！？!?\n]+/g) ?? []) for (let i = 0; i < s.length; i += max) {
    const p = s.slice(i, i + max)
    if (out.length && out[out.length - 1].length + p.length <= max) out[out.length - 1] += p; else out.push(p)
  }
  return out
}

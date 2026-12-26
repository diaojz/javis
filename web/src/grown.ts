import { del, get, KIND, type Memory } from './api'
import { act, clock, day, h } from './dom'

export interface Grown { growing: boolean; last: number; leaves: Memory[] }
interface Roots {
  origin: { mode: 'jarvis' | 'future'; ts: number; doc: number; said: string | null; fog: number | null; title: string | null } | null
  bonds: { id: number; kind: string; why: string; ts: number; n: number; private: boolean; memory: Memory }[]
}
interface Host { pid(): string; open(id: number): void; go(fog: number): void; grew(ids: number[]): Promise<void>; lost(): Promise<void> }

const EVERY = 5000, MOST = 48                       // four minutes; what takes longer is seen with the next answer

/** One quiet line under the conversation when a sentence has grown into the tree. It asks only after an answer, and only until the tree has settled. */
export class Sprouts {
  readonly el = h('div', { class: 'grown', role: 'status', hidden: true })
  private last: number | null = null
  private run: AbortController | null = null
  constructor(private host: Host) { addEventListener('pagehide', () => this.stop()) }

  /** Another person, or the first look: remember what is there already. */
  async enter() {
    this.clear(); this.last = null
    const pid = this.host.pid(), g = await get<Grown>(`/p/${pid}/grown?after=${Number.MAX_SAFE_INTEGER}`)
    if (pid !== this.host.pid()) return
    this.last = g.last
    if (g.growing) this.watch()
  }
  stop() { this.run?.abort(); this.run = null }
  clear() { this.stop(); this.el.hidden = true; this.el.replaceChildren() }

  /** An answer has been given: something may grow in a while. */
  watch() {
    if (this.last === null) return
    this.stop()
    const my = this.run = new AbortController()
    void this.look(this.host.pid(), my.signal).catch(() => {}).finally(() => { if (this.run === my) this.run = null })
  }
  private async look(pid: string, off: AbortSignal) {
    for (let i = 0; i < MOST; i++) {
      await rest(EVERY, off)
      const g = await get<Grown>(`/p/${pid}/grown?after=${this.last}`)
      if (off.aborted || pid !== this.host.pid()) return
      this.last = Math.max(this.last ?? 0, g.last)
      if (g.leaves.length) { await this.host.grew(g.leaves.map(m => m.id)); if (off.aborted) return; this.tell(pid, g.leaves) }
      if (!g.growing) return
    }
  }

  private tell(pid: string, ms: Memory[]) {
    const rows = ms.map(m => {
      const row: HTMLElement = h('p', {}, h('button', { type: 'button', class: 'said', title: '打开这段记忆', onclick: () => this.host.open(m.id) }, `「${m.text}」`),
        h('button', { type: 'button', class: 'ghost', 'aria-label': `撤回「${m.text.slice(0, 20)}」`, onclick: act(async () => {
          await del(`/p/${pid}/docs/${m.doc}`)
          row.remove()
          if (!this.el.querySelector('p')) this.clear()
          else this.head()
          await this.host.lost()
        }) }, '撤回'))
      return row
    })
    this.el.replaceChildren(h('header', {}, h('span', {}), h('button', { type: 'button', class: 'ghost', 'aria-label': '收起这条提示', onclick: () => this.clear() }, '收起')), ...rows, ...this.el.querySelectorAll('p'))
    this.head(); this.el.hidden = false
  }
  private head() {
    const n = this.el.querySelectorAll('p').length
    this.el.querySelector('header span')!.textContent = n > 1 ? `记下了你说的 ${n} 句话` : '记下了你说的一句话'
  }
}

/** Waits, and also as long as nobody is looking at the page. */
const rest = (ms: number, off: AbortSignal) => new Promise<void>((ok, no) => {
  const end = () => { clearTimeout(t); document.removeEventListener('visibilitychange', seen); off.removeEventListener('abort', stop) }
  const stop = () => { end(); no(off.reason) }, seen = () => { if (!document.hidden && late) { end(); ok() } }
  let late = false
  const t = setTimeout(() => { late = true; seen() }, ms)
  document.addEventListener('visibilitychange', seen); off.addEventListener('abort', stop)
})

/** For the card of a memory: which conversation it came from, and what it is tied to and why. */
export async function roots(host: Host, id: number, close: () => void): Promise<HTMLElement | null> {
  const pid = host.pid(), { origin: o, bonds } = await get<Roots>(`/p/${pid}/chunk/${id}/roots`)
  if (!o && !bonds.length) return null
  return h('div', { class: 'roots' },
    o && h('section', {}, h('h3', {}, '来自哪次对话'),
      h('p', {}, `${clock(o.ts)}，你对${o.mode === 'future' ? ' 2030 年的自己' : ' JARVIS '}说的${o.title ? `，在「${o.title}」里` : ''}`),
      o.said ? h('blockquote', {}, o.said) : h('p', { class: 'hint' }, '那段对话已经删除，这句话还留着。'),
      h('div', { class: 'row' }, o.fog !== null && h('button', { type: 'button', class: 'ghost', onclick: () => { close(); host.go(o.fog!) } }, '回到那次对话'),
        h('button', { type: 'button', class: 'ghost', onclick: act(async () => { await del(`/p/${pid}/docs/${o.doc}`); close(); await host.lost() }) }, '撤回这片叶子'))),
    bonds.length > 0 && h('section', {}, h('h3', {}, '与它相连的记忆'), h('ul', {}, bonds.map(b => h('li', {},
      h('button', { type: 'button', class: 'said', onclick: () => { close(); host.open(b.memory.id) } }, h('small', {}, `${KIND[b.memory.kind] ?? b.memory.kind} · ${day(b.memory.ts)}`), b.memory.text.slice(0, 80)),
      h('p', { class: 'hint' }, `${b.why}${b.n > 1 ? `，一共 ${b.n} 次` : ''}${b.private ? ' · 只留本机' : ''}`))))))
}

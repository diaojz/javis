import { del, events, get, post, KIND } from './api'
import { act, day, h, modal, toast } from './dom'
import { Lights } from './lights'
import { pieces } from './marks'
import type { Stage } from './stage'
import { Veil } from './veil'

interface Source { id: number; title: string; ts: number | null; kind: string }
interface Guess { id: number; turn: number; text: string; sources: Source[]; agreed: number | null }
interface Light { id: number; fog: number; text: string; deed: string; sources: Source[]; ts: number }
interface Said { id: number; role: 'user' | 'assistant'; text: string; ts: number; meta: { sources?: Source[]; danger?: boolean } }
interface Brief { id: number; title: string; opened: number; seen: number; private: number; said: number; lights: Light[] }
interface Fog extends Omit<Brief, 'said'> { turns: Said[]; guesses: Guess[] }
interface Host { sky: Stage; log: HTMLElement; pid(): string; open(id: number): void; ask(text: string): void; busy(): boolean; go(id: number | null): void }

const month = (t: number | null) => t ? new Date(t * 1000).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' }) : '时间未知'
const NEW = -1
/** What is read aloud: the words without their marks. */
export const plain = (s: string) => pieces(s).map(p => p.text).join('')

/** The voice of 2030 in the tree. It speaks in the same conversation as the other two; the mist around the tree is what is not clear yet. */
export class Future {
  readonly lights: Lights
  readonly veil: Veil
  private list: Brief[] = []; private fog: Fog | null = null; private on = false; private turn = 0
  constructor(private host: Host) {
    this.lights = new Lights(host.sky); this.veil = new Veil(() => host.sky.calm)
    this.lights.onpick = s => { if (this.list.find(f => f.id === s.key)?.lights.length) this.card(s.key); else host.go(s.key === NEW ? null : s.key) }
  }
  private get base() { return `/p/${this.host.pid()}/fogs` }

  async load(born: number | null = null) {
    const pid = this.host.pid(), list = await get<Brief[]>(this.base)
    if (pid !== this.host.pid()) return
    this.list = list
    this.lights.set([...list.map(f => ({ key: f.id, title: f.title, lit: f.lights.length > 0, i: f.id - 1 })), { key: NEW, title: '一团还没有名字的雾', lit: false, i: list.at(-1)?.id ?? 0 }], born)
  }
  clear() { this.list = []; this.fog = null; this.lights.set([]); this.leave() }
  leave() { this.on = false; this.turn++; this.air() }
  /** The mist belongs to the tree: from the planet it is only the lights that are seen. */
  air() {
    const n = this.fog?.turns.filter(t => t.role === 'assistant').length ?? 0, seen = this.on && !document.body.classList.contains('away')
    this.veil.set('mist', !seen ? 0 : this.fog?.lights.length ? 0.22 : Math.max(0.42, 1 - n * 0.15)); this.veil.set('warm', this.fog?.lights.length ? 1 : 0)
  }

  /** `id`: this one; null: a new one; undefined: go on where it was left, unless that has found its light. */
  async enter(id?: number | null) {
    const my = ++this.turn, last = [...this.list].sort((a, b) => b.seen - a.seen)[0]
    this.on = true
    const want = id === undefined ? last && !last.lights.length ? last.id : null : id, fog = want === null ? null : await get<Fog>(`${this.base}/${want}`)
    if (my !== this.turn) return
    this.fog = fog; this.draw(); this.air()
  }

  private chip(s: Source, text = month(s.ts)) { return h('button', { type: 'button', class: 'from', title: s.title, 'aria-label': `打开原始记忆：${s.title}，${day(s.ts)}`, onclick: () => this.host.open(s.id) }, text) }
  private sources(list: Source[]) { return h('div', { class: 'froms' }, list.map(s => this.chip(s, `${day(s.ts)} · ${KIND[s.kind] ?? s.kind}`))) }

  /** Why this place shines, and the way to the memories behind it. */
  private card(id: number) {
    const f = this.list.find(f => f.id === id)
    if (!f?.lights.length) return
    const l = f.lights.at(-1)!, m = modal('为什么亮',
      h('p', { class: 'insight' }, l.text), l.deed ? h('p', {}, '小行动：' + l.deed) : null,
      h('p', { class: 'hint' }, `${day(l.ts)}，你说清「${f.title}」时认可的一句。${l.sources.length ? '它来自这些记忆：' : '那次对话没有引用任何记忆。'}`),
      this.sources(l.sources),
      f.lights.length > 1 ? h('details', {}, h('summary', {}, `更早的 ${f.lights.length - 1} 句`), f.lights.slice(0, -1).reverse().map(x => h('p', {}, `${day(x.ts)}：${x.text}`))) : null,
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => { m.close(); this.host.go(id); this.under(l) } }, '到树下看'),
        h('span', { class: 'grow' }),
        h('button', { type: 'button', class: 'ghost', onclick: act(async () => { await del(`${this.base}/${id}/lights/${l.id}`); m.close(); await this.load(); if (this.on && this.fog?.id === id) await this.enter(id); toast('这句已经撤下') }) }, '撤下这句')))
    m.classList.add('lamp')
  }
  private under(l: Light) { if (l.sources.length) this.host.sky.highlight(l.sources.map(s => s.id), true) }

  // ---------------------------------------------------------------- the conversation
  /** One answer; every sentence knows where it comes from. */
  private answer(t: Said) {
    const list = t.meta.sources ?? [], box = h('div', { class: 'turn assistant future' }), text = h('p')
    if (t.meta.danger) box.append(h('small', {}, '先停在这里 · 现在是 AI 在说话'))
    for (const p of pieces(t.text)) {
      const from = p.refs.map(n => list[n - 1]).filter(Boolean), s = h('span', { class: `piece ${p.kind}` }, p.text.replace(/\n+/g, '\n'))
      if (p.kind === 'known') s.append(...from.slice(0, 3).map(x => this.chip(x)))
      if (p.kind === 'dream') s.append(h('i', { class: 'from' }, '想象'))
      if (p.kind === 'guess') {
        const b = h('button', { type: 'button', class: 'from', 'aria-expanded': 'false', onclick: () => {
          const open = b.getAttribute('aria-expanded') === 'true'
          box.querySelectorAll('.ground').forEach(e => e.remove()); box.querySelectorAll('[aria-expanded]').forEach(e => e.setAttribute('aria-expanded', 'false'))
          if (!open) { b.setAttribute('aria-expanded', 'true'); box.append(h('div', { class: 'ground' }, h('p', { class: 'hint' }, '这句是推断，不是你说过的事实。依据：'), this.sources(from))); this.host.sky.highlight(from.map(x => x.id), true) }
        } }, '推断')
        s.append(b)
      }
      text.append(s)
    }
    box.append(text); return box
  }
  private draw() {
    const { log } = this.host, f = this.fog, today = day(Date.now() / 1000), kids: Node[] = []
    if (!f) {
      const old = [...this.list].sort((a, b) => b.seen - a.seen).slice(0, 5)
      log.replaceChildren(h('div', { class: 'intro' }, h('p', {}, '我是 2030 年的你，只记得你记得的事。说一件你还没想明白的。'),
        old.map(x => h('button', { type: 'button', class: 'ghost', onclick: () => this.host.go(x.id) }, x.lights.length ? `看清过：${x.lights.at(-1)!.text}` : `接着说：${x.title}`))))
      return
    }
    let last = today
    for (const t of f.turns) {
      const on = day(t.ts)
      if (on !== last) { kids.push(h('p', { class: 'hint' }, on)); last = on }
      kids.push(t.role === 'user' ? h('div', { class: 'turn user' }, t.text) : this.answer(t))
    }
    const end = f.turns.at(-1)
    if (end?.role === 'user' && !this.host.busy()) kids.push(h('div', { class: 'row' }, h('span', { class: 'hint' }, '这句还没有等到回答'), h('button', { type: 'button', class: 'ghost', onclick: () => this.host.ask(end.text) }, '再问一次')))
    for (const l of f.lights) kids.push(h('div', { class: 'seen' }, h('small', {}, `${day(l.ts)}，你看清了`), h('p', { class: 'insight' }, l.text), l.deed ? h('p', { class: 'hint' }, '小行动：' + l.deed) : null, l.sources.length ? h('button', { type: 'button', class: 'from', onclick: () => this.under(l) }, `来自 ${l.sources.length} 段记忆`) : null))
    if (end?.role === 'assistant' && !end.meta.danger) kids.push(this.foot())
    if (f.private) kids.push(h('p', { class: 'hint' }, '这里用到了只留本机的记忆，由本机模型回答'))
    log.replaceChildren(...kids); log.scrollTop = log.scrollHeight
  }
  private foot() {
    const row = h('div', { class: 'row foot' }, h('button', { type: 'button', class: 'ghost', onclick: () => { row.replaceWith(this.ending()); this.host.log.scrollTop = this.host.log.scrollHeight } }, '看清了一点，留下一句'),
      h('button', { type: 'button', class: 'ghost', onclick: () => this.wipe() }, '抹去这段'))
    return row
  }
  private wipe() {
    const id = this.fog!.id, m = modal('抹去这段对话？', h('p', {}, '这里说过的话、推断和点亮的句子都会删除，不能恢复。你的记忆不受影响，已经长到树上的话也会留下。'), h('div', { class: 'row end' },
      h('button', { class: 'danger', type: 'button', onclick: act(async () => { await del(`${this.base}/${id}`); m.close(); await this.load(); if (this.on) await this.enter(null) }) }, '抹去')))
  }
  /** What stays is said by the person alone; an inference only counts once they agree to it. */
  private ending() {
    const f = this.fog!, guess = f.guesses.at(-1), seen = h('textarea', { rows: 2, maxlength: 300 }), deed = h('input', { maxlength: 300 })
    const light = h('button', { type: 'submit' }, '点亮'), warn = h('p', { class: 'warn', role: 'alert' })
    const yes = h('button', { type: 'button', class: 'ghost' }, '是这样'), no = h('button', { type: 'button', class: 'ghost' }, '不是')
    const paint = () => { yes.setAttribute('aria-pressed', String(guess?.agreed === 1)); no.setAttribute('aria-pressed', String(guess?.agreed === 0)); light.disabled = !seen.value.trim(); seen.placeholder = guess?.agreed === 1 ? guess.text : '用你自己的话' }
    const judge = (agreed: boolean) => act(async () => {
      await post(`${this.base}/${f.id}/guesses/${guess!.id}`, { agreed }); guess!.agreed = agreed ? 1 : 0
      if (agreed && !seen.value.trim()) seen.value = guess!.text; else if (!agreed && seen.value === guess!.text) seen.value = ''
      paint()
    })
    yes.addEventListener('click', judge(true)); no.addEventListener('click', judge(false)); seen.addEventListener('input', paint)
    if (guess?.agreed === 1) seen.value = guess.text
    paint()
    return h('form', { class: 'ending', onsubmit: async (e: Event) => {
      e.preventDefault(); light.disabled = true
      try {
        const done = await post<Fog>(`${this.base}/${f.id}/lights`, { text: seen.value.trim(), deed: deed.value })
        await this.load(f.id)
        if (!this.on || this.fog?.id !== f.id) return
        this.fog = done; this.draw(); this.air(); this.under(done.lights.at(-1)!)
      } catch (x) { warn.textContent = (x as Error).message; paint() }
    } }, guess ? h('div', {}, h('small', {}, '一个推断，由你来定'), h('p', { class: 'insight' }, guess.text), this.sources(guess.sources), h('div', { class: 'row' }, yes, no)) : null,
    h('label', { class: 'field' }, h('span', {}, '你看清了什么？'), seen), h('label', { class: 'field' }, h('span', {}, '一个小行动（可不填）'), deed), warn,
    h('div', { class: 'row' }, light, h('button', { type: 'button', class: 'ghost', onclick: () => this.draw() }, '先不留')))
  }

  /** Says it and waits. Returns what is to be read aloud, or '' when no answer came. */
  async say(text: string, signal: AbortSignal): Promise<string> {
    const { log, sky } = this.host, base = this.base, my = ++this.turn, here = () => my === this.turn && this.on
    const hint = h('p', { class: 'hint' }, '正在想起'), words = h('div', { class: 'words' }), end = this.fog?.turns.at(-1)
    log.querySelector('.intro')?.remove(); log.querySelectorAll('.foot, .ending, :scope > .row').forEach(e => e.remove())
    if (end?.role !== 'user' || end.text !== text) log.append(h('div', { class: 'turn user' }, text))
    log.append(hint, words); log.scrollTop = log.scrollHeight; this.veil.set('breath', 1)
    let fog = this.fog, bad = '', done = false
    try {
      if (!fog) { fog = await post<Fog>(base, { text }); if (here()) this.fog = fog }
      for await (const [ev, v] of events(`${base}/${fog.id}/say`, { text }, signal)) {
        if (ev === 'done') { fog = v as Fog; done = true }
        else if (ev === 'error') bad = v.message
        if (!here()) continue
        if (ev === 'recall') { hint.textContent = v.hits.length ? `想起了 ${v.hits.length} 段记忆，正在读${v.private ? '，由本机模型回答' : ''}` : '没有想起相关的记忆'; sky.highlight(v.hits.map((x: Source) => x.id), true) }
        else if (ev === 'words' && v.length) {
          hint.textContent = '你说过'; sky.highlight(v.map((x: Source) => x.id), true)
          words.append(...(v as (Source & { text: string })[]).slice(0, 4).map((w, i) => h('button', { type: 'button', class: 'word', style: `animation-delay:${i * 900}ms`, onclick: () => this.host.open(w.id) }, w.text, h('small', {}, day(w.ts))))); log.scrollTop = log.scrollHeight
        } else if (ev === 'danger') { words.remove(); hint.textContent = ''; sky.highlight(null) }
      }
    } catch (e) { bad = (e as Error).name === 'AbortError' ? '停下了' : (e as Error).message }
    if (!done && fog) fog = await get<Fog>(`${base}/${fog.id}`).catch(() => fog)
    await this.load().catch(() => {})
    if (!here()) return ''
    this.veil.set('breath', 0); this.fog = fog
    return this.settle(done, bad)
  }
  /** The wait is over: an unanswered line may be asked again. */
  settled() { const row = this.host.log.querySelector(':scope > .warn'); if (this.on && row && this.fog?.turns.at(-1)?.role === 'user') { this.draw(); this.host.log.append(row); this.host.log.scrollTop = this.host.log.scrollHeight } }
  private settle(done: boolean, bad: string) {
    this.draw(); this.air()
    if (!done) { this.host.log.append(h('p', { class: 'warn', role: 'alert' }, bad || '没有等到回答')); this.host.log.scrollTop = this.host.log.scrollHeight; return '' }
    const t = this.fog!.turns.at(-1)!, at = (t.meta.sources ?? []), cited = pieces(t.text).flatMap(p => p.refs).map(n => at[n - 1]?.id).filter(Boolean)
    if (cited.length && !t.meta.danger) this.host.sky.highlight(cited, true)
    return plain(t.text)
  }
}

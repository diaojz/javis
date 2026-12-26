import { forget } from './face'
import type { Quality } from './pace'
import { del, events, get, patch, post, raw, DEMO, KIND } from './api'
import type { Claim, Distill, Doc, Interview, Job, Memory, Persona, Person, Portrait, Settings, Stats, System } from './api'
import { act, clock, day, h, modal, num, size, toast } from './dom'
import { pieces } from './find'
import type { Stage } from './stage'
import { record } from './voice'
import type { Recording } from './voice'

export interface Ctx {
  sys: System; pid: string; persona: Persona; stats: Stats; jobs: Job[]; sky: Stage
  open(id: number): void
  show(panel: string, arg?: string): void
  upload(files: File[]): Promise<void>
  poll(): Promise<void>
  refresh(): Promise<void>
  reboot(): Promise<void>; say(text: string): void
}
/** A panel fills the drawer. `alive()` turns false once the drawer shows something else. */
/** What is imported next may only be read by the model on this computer. */
export const tier = { own: false }
export type Panel = (c: Ctx, box: HTMLElement, alive: () => boolean, arg?: string) => void | Promise<void>

export function memoryCard(c: Ctx, m: Memory, q = '') {
  return h('button', { class: 'memory', type: 'button', onclick: () => c.open(m.id) },
    m.thumb && h('img', { src: `/api/p/${c.pid}/thumb/${m.id}`, alt: '', loading: 'lazy' }),
    h('span', { class: 'meta' }, `${KIND[m.kind] ?? m.kind} · ${day(m.ts)} · ${m.title}`),
    h('span', { class: 'excerpt' }, pieces(m.text, q).map(p => p.hit ? h('mark', {}, p.s) : p.s)))
}

export function micButton(target: HTMLTextAreaElement | HTMLInputElement) {
  let rec: Recording | null = null
  const b = h('button', { type: 'button', class: 'ghost', onclick: async () => {
    if (rec) return rec.stop()
    b.disabled = true
    try {
      rec = await record(v => b.style.setProperty('--level', String(v)), false)
      b.disabled = false; b.textContent = '说完了'; b.classList.add('live')
      const wait = rec.text.finally(() => { rec = null; b.classList.remove('live') })
      const t = await wait
      if (t) target.value += (target.value ? '\n' : '') + t
      else toast('没有听到人声')
    } catch (e) { toast((e as Error).message, true) }
    b.disabled = false; b.textContent = '口述'
  } }, '口述')
  return b
}

const field = (label: string, input: HTMLElement, hint?: string) => h('label', { class: 'field' }, h('span', {}, label), input, hint && h('small', {}, hint))
const empty = (text: string, ...more: Node[]) => h('div', { class: 'empty' }, h('p', {}, text), ...more)

// ---------------------------------------------------------------- import
/** Instructions to hand to an AI on this computer. Fetched ahead: a browser only lets a click copy at once. */
function handoff(c: Ctx) {
  if (DEMO) return ''
  const what = h('input', { placeholder: '例如：我的微博；微信里和小王的聊天', maxlength: 200, 'aria-label': '要接入的数据' })
  const text = h('textarea', { rows: 10, readonly: true, 'aria-label': '给 AI 的说明' })
  const more = h('details', {}, h('summary', {}, '查看说明全文'), text)
  const copy = h('button', { type: 'button', disabled: true, onclick: act(async () => {
    try { await navigator.clipboard.writeText(text.value); toast('已复制，发给这台电脑上的 AI 即可') }
    catch { more.open = true; text.focus(); text.select(); toast('浏览器不让自动复制，已选中全文，请手动复制', true) }
  }) }, '复制说明')
  let guide = ''
  const fill = () => { text.value = guide + (what.value.trim() ? `\n${what.value.trim()}\n` : '') }
  what.addEventListener('input', fill)
  void raw('GET', `/p/${c.pid}/guide`).then(r => r.text()).then(t => { guide = t; fill(); copy.disabled = false })
    .catch(e => toast(`没有取到给 AI 的说明：${(e as Error).message}`, true))
  return h('section', { class: 'panel handoff' },
    h('h3', {}, '让 AI 帮忙导入'),
    h('p', { class: 'hint' }, '微博、微信、抖音等平台的数据，可以让这台电脑上的 AI（如 Claude Code、Codex）去取。写明要接入什么，复制说明发给它；它会先给你看样例，等你同意再写入。'),
    h('form', { class: 'row', onsubmit: (e: Event) => e.preventDefault() }, what, copy), more)
}

const feed: Panel = async (c, box, alive) => {
  const pick = h('input', { type: 'file', multiple: true, hidden: true, onchange: async () => { const fs = [...pick.files!]; pick.value = ''; await c.upload(fs) } })
  const own = h('input', { type: 'checkbox', checked: tier.own, onchange: () => { tier.own = own.checked } })
  const path = h('input', { placeholder: '~/Documents/日记', 'aria-label': '文件夹路径' })
  const title = h('input', { placeholder: '标题（可不填）', maxlength: 120, 'aria-label': '标题' })
  const note = h('textarea', { rows: 4, placeholder: '写下一段想让 JARVIS 记住的事', 'aria-label': '手记内容' })
  const sources = h('div', { class: 'row wrap' }), jobs = h('div', { class: 'jobs' }), docs = h('div', { class: 'docs' })
  box.append(
    pick,
    h('button', { class: 'drop', type: 'button', onclick: () => pick.click() }, h('b', {}, '选择文件，或直接拖进窗口'), h('span', {}, '聊天记录、文档、照片、录音、视频、压缩包')),
    h('label', { class: 'check' }, own, '只留本机：家人、工作等内容只由这台电脑上的模型读取，对拖进来的文件、下面的文件夹和手记都生效'),
    jobs,
    h('h3', {}, '导入文件夹'),
    h('form', { class: 'row', onsubmit: (e: Event) => e.preventDefault() }, path, h('button', { onclick: act(async () => {
      if (!path.value.trim()) return
      const js = await post<Job[]>(`/p/${c.pid}/path`, { path: path.value.trim(), private: tier.own })
      path.value = ''; toast(`${js.length} 个文件已排队`); await c.poll()
    }) }, '导入')),
    h('p', { class: 'hint' }, '也可以把文件放进收件箱，会自动导入：', h('code', {}, c.stats.inbox)),
    handoff(c),
    h('h3', {}, '写手记'), title, note,
    h('div', { class: 'row end' }, micButton(note), h('button', { type: 'button', onclick: act(async () => {
      if (!note.value.trim()) return
      const r = await post<{ duplicate?: boolean }>(`/p/${c.pid}/note`, { text: note.value, title: title.value.trim() || '手记', private: tier.own })
      toast(r.duplicate ? '这段内容已经记过了' : '已记住'); note.value = title.value = ''
      await c.refresh(); if (alive()) await list()
    }) }, '记住')),
    h('h3', {}, '这台电脑上的数据'), sources,
    h('h3', {}, '已导入'), docs)

  const drawJobs = () => {
    if (!alive()) return
    const rank = { running: 0, queued: 1, failed: 2, done: 3, skipped: 4 }
    const js = [...c.jobs].sort((a, b) => rank[a.state] - rank[b.state] || b.created - a.created)
    jobs.replaceChildren(...js.slice(0, 12).map(j => h('div', { class: 'job ' + j.state },
      h('span', { class: 'name' }, j.name), h('span', { class: 'step' }, j.error || j.step),
      j.state === 'running' && h('progress', { max: 1, value: j.progress }),
      j.warnings.length > 0 && h('details', {}, h('summary', {}, `${j.warnings.length} 条提醒`), j.warnings.map(w => h('p', {}, w))))),
      js.length > 12 ? h('p', { class: 'hint' }, `另有 ${js.length - 12} 个任务`) : '')
  }
  let doneSeen = c.jobs.filter(j => j.state === 'done').length
  const onjobs = () => {
    if (!alive()) return removeEventListener('jarvis:jobs', onjobs)
    drawJobs()
    const n = c.jobs.filter(j => j.state === 'done').length
    if (n !== doneSeen) { doneSeen = n; void list().catch(() => {}) }
  }
  addEventListener('jarvis:jobs', onjobs)
  drawJobs()

  /** Every sentence is a document of its own, so all of them share one line that opens. */
  function said(d: Doc) {
    const rows = h('div', {}), all = h('details', { class: 'leaves' }, h('summary', {}, h('span', { class: 'name' }, d.title), h('span', { class: 'step' }, `${num(d.leaves!)} 句你说过的话 · ${day(d.added)}`)), rows)
    all.addEventListener('toggle', () => { if (all.open && !rows.childElementCount) void draw().catch(e => toast(e.message, true)) })
    const draw = async () => {
      const ls = await get<Doc[]>(`/p/${c.pid}/docs?source=dialog`)
      rows.replaceChildren(...ls.map(l => {
        const row: HTMLElement = h('div', { class: 'doc' }, h('button', { type: 'button', class: 'said', onclick: () => c.open(l.chunk!) }, l.text ?? ''), h('span', { class: 'step' }, `${day(l.added)}${l.private ? ' · 只留本机' : ''}`),
          h('button', { type: 'button', class: 'ghost', 'aria-label': `撤回「${(l.text ?? '').slice(0, 20)}」`, onclick: act(async () => { await del(`/p/${c.pid}/docs/${l.id}`); row.remove(); await c.refresh(); if (alive() && !rows.childElementCount) await list() }) }, '撤回'))
        return row
      }))
    }
    return all
  }
  async function list() {
    const ds = await get<Doc[]>(`/p/${c.pid}/docs`)
    docs.replaceChildren(...(ds.length ? ds.map(d => d.leaves ? said(d) : h('div', { class: 'doc' },
      h('span', { class: 'name' }, d.title), h('span', { class: 'step' }, `${KIND[d.kind] ?? d.kind} · ${num(d.chunks)} 段 · ${day(d.added)}${d.private ? ' · 只留本机' : ''}`),
      h('button', { class: 'ghost', type: 'button', 'aria-label': `删除 ${d.title}`, onclick: () => {
        const m = modal('删除这份资料？', h('p', {}, `「${d.title}」和它的 ${num(d.chunks)} 段记忆会从 JARVIS 里删除，不能恢复。你电脑上的原文件不受影响。`),
          h('div', { class: 'row end' }, h('button', { class: 'danger', onclick: act(async () => {
            await del(`/p/${c.pid}/docs/${d.id}`); m.close(); toast('已删除'); await c.refresh(); if (alive()) await list()
          }) }, '删除')))
      } }, '删除'))) : [empty('还没有资料。先拖几个文件进来。')]))
  }
  const [cs] = await Promise.all([get<{ id: string; name: string; found: boolean }[]>('/connectors'), list()])
  sources.replaceChildren(...cs.map(s => h('button', { type: 'button', class: 'ghost', disabled: !s.found, title: s.found ? '只读取副本，不改动原数据' : '这台电脑上没有找到', onclick: act(async () => {
    await post(`/p/${c.pid}/connect/${s.id}`); toast(`${s.name} 已排队`); await c.poll()
  }) }, s.name)))
}

// ---------------------------------------------------------------- timeline
const timeline: Panel = async (c, box, alive) => {
  const months = c.stats.months, list = h('div', { class: 'list' })
  if (!months.length) { box.append(empty('还没有带时间的记忆。', h('button', { type: 'button', onclick: () => c.show('feed') }, '导入资料'))); return }
  const top = Math.max(...months.map(m => m[1]))
  const span = (m: string): [number, number] => { const [y, mo] = m.split('-').map(Number); return [+new Date(y, mo - 1, 1) / 1000, +new Date(y, mo, 1) / 1000] }
  let range: [number, number] | null = null, turn = 0
  const bars = months.map(([m, n]) => h('button', { type: 'button', title: `${m} · ${n} 段`, 'aria-label': `${m}，${n} 段记忆`, 'aria-pressed': 'false', onclick: (e: Event) => {
    const b = e.currentTarget as HTMLElement, on = b.getAttribute('aria-pressed') === 'true'
    bars.forEach(x => x.setAttribute('aria-pressed', 'false'))
    range = on ? null : span(m)
    if (!on) b.setAttribute('aria-pressed', 'true')
    label.textContent = on ? all : `${m} · ${num(n)} 段`
    c.sky.highlight(range ? c.sky.between(...range) : null)
    void load(true).catch(x => toast(x.message, true))
  } }, h('i', { style: `height:${Math.max(4, Math.sqrt(n / top) * 100)}%` })))
  const all = `${months[0][0]} 至 ${months.at(-1)![0]}`, label = h('p', { class: 'hint' }, all)
  const more = h('button', { type: 'button', class: 'ghost wide', onclick: act(() => load(false)) }, '更早')
  box.append(h('div', { class: 'bars' }, bars), label, list, more)
  let before: number | null = null, beforeId: number | null = null
  async function load(reset: boolean) {
    const my = reset ? ++turn : turn
    if (reset) { before = range ? range[1] : null; beforeId = null }
    const q = new URLSearchParams({ limit: '60' })
    if (before !== null) q.set('before', String(before))
    if (beforeId !== null) q.set('before_id', String(beforeId))
    if (range) q.set('after', String(range[0]))
    const ms = await get<Memory[]>(`/p/${c.pid}/timeline?${q}`)
    if (!alive() || my !== turn) return
    if (reset) list.replaceChildren()
    list.append(...ms.map(m => memoryCard(c, m)))
    before = ms.at(-1)?.ts ?? before; beforeId = ms.at(-1)?.id ?? beforeId
    more.hidden = ms.length < 60
  }
  await load(true)
}

// ---------------------------------------------------------------- search
interface Source { n: number; title: string; url: string }
/** An answer with its marks turned into controls: [2] opens that memory, [W1] opens that web page. */
function marked(c: Ctx, text: string, hits: Memory[], web: Source[]): Node[] {
  return text.replace(/\*\*/g, '').split(/(\[W?\d+\])/).filter(Boolean).map(s => {
    const m = /^\[(W?)(\d+)\]$/.exec(s), n = Number(m?.[2])
    if (!m) return document.createTextNode(s)
    if (m[1]) { const w = web.find(x => x.n === n); return w ? h('a', { class: 'cite web', href: w.url, title: w.title, target: '_blank', rel: 'noopener noreferrer' }, `W${n}`) : document.createTextNode('') }
    const hit = hits[n - 1]
    return hit ? h('button', { type: 'button', class: 'cite', 'aria-label': `查看记忆 ${n}`, onclick: () => c.open(hit.id) }, n) : document.createTextNode('')
  })
}

/** Typing lists matching memories at once. Enter asks the model, which reads them and searches the web too. */
const search: Panel = async (c, box, alive, arg) => {
  const demo = import.meta.env.MODE === 'demo'
  const q = h('input', { type: 'search', maxlength: 1000, placeholder: '问一个问题，或输入人、地点、时间', 'aria-label': 'AI 搜索' })
  const go = h('button', { type: 'submit' }, 'AI 搜索')
  const net = h('input', { type: 'checkbox' })
  net.checked = !demo && localStorage.getItem('search-web') !== '0'; net.disabled = demo
  net.addEventListener('change', () => localStorage.setItem('search-web', net.checked ? '1' : '0'))
  const kind = h('select', { 'aria-label': '类型' }, h('option', { value: '' }, '全部类型'), Object.keys(c.stats.kinds).map(k => h('option', { value: k }, KIND[k] ?? k)))
  const who = h('select', { 'aria-label': '人物' }, h('option', { value: '' }, '所有人'), c.stats.people_top.filter(p => !p.self).map(p => h('option', { value: p.name }, p.name)))
  if (arg && ![...who.options].some(o => o.value === arg)) who.append(h('option', { value: arg }, arg))
  const reply = h('section', { class: 'reply', hidden: true, 'aria-label': 'AI 答案' })
  const info = h('p', { class: 'hint' }), list = h('div', { class: 'list' })
  let turn = 0, t = 0, asking: AbortController | null = null

  const run = async () => {
    clearTimeout(t)
    const my = ++turn, text = q.value.trim() || who.value
    if (!text) { list.replaceChildren(); info.textContent = ''; c.sky.highlight(null); return }
    const p = new URLSearchParams({ q: text, k: '40' })
    if (kind.value) p.set('kind', kind.value)
    if (who.value) p.set('person', who.value)
    try {
      const r = await get<{ hits: Memory[]; total: number; ms: number }>(`/p/${c.pid}/search?${p}`)
      if (my !== turn || !alive()) return
      info.textContent = r.hits.length ? `本地找到 ${r.hits.length} 段相关记忆 · ↑ ↓ 选择，Enter 打开` : '本地没有相关记忆，可以按 Enter 让 AI 联网找。'
      list.replaceChildren(...r.hits.map(m => memoryCard(c, m, text)))
      c.sky.highlight(r.hits.map(m => m.id))
    } catch (e) { toast((e as Error).message, true) }
  }

  const ask = async () => {
    const text = q.value.trim()
    if (asking) return asking.abort()
    if (!text) return q.focus()
    const mine = asking = new AbortController(), pid = c.pid
    // Leaving the panel stops the work, and with it the cost.
    const watch = window.setInterval(() => { if (!alive()) mine.abort() }, 500)
    const state = h('p', { class: 'state' }, '正在翻找记忆'), out = h('div', { class: 'answer typing', 'aria-live': 'polite' }), foot = h('div', { class: 'sources' })
    let hits: Memory[] = [], web: Source[] = [], full = '', shown = 0, raf = 0
    reply.hidden = false; reply.replaceChildren(state, out, foot); go.textContent = '停止'
    // Tokens arrive in bursts; showing them at an even pace reads as one stream.
    const draw = () => {
      raf = 0
      if (shown >= full.length) return
      shown = Math.min(full.length, shown + Math.max(2, Math.ceil((full.length - shown) / 14)))
      out.replaceChildren(...marked(c, full.slice(0, shown).replace(/\[W?\d*$/, ''), hits, web))
      raf = requestAnimationFrame(draw)
    }
    try {
      for await (const [ev, d] of events(`/p/${pid}/ask`, { text, web: net.checked, kind: kind.value || null, person: who.value || null }, mine.signal)) {
        if (ev === 'recall') { hits = d.hits; c.sky.highlight(hits.map(m => m.id)) }
        else if (ev === 'step') state.textContent = d
        else if (ev === 'queries') { state.textContent = '正在联网搜索'; foot.append(h('p', { class: 'hint' }, `搜索词：${(d as string[]).join(' / ')}`)) }
        else if (ev === 'sources') { web = d; foot.append(...web.map(w => h('a', { href: w.url, target: '_blank', rel: 'noopener noreferrer' }, h('b', {}, `W${w.n}`), w.title))) }
        else if (ev === 'offline') foot.append(h('p', { class: 'warn' }, `这次没有联网：${d}`))
        else if (ev === 'token') { full += d; state.hidden = true; raf ||= requestAnimationFrame(draw) }
        else if (ev === 'error') throw new Error(d.message)
      }
      if (web.length && full && alive()) {
        const save = h('button', { type: 'button', class: 'ghost', onclick: act(async () => {
          const body = `问：${text}\n\n${full.replace(/\s?\[\d+\]/g, '')}\n\n来源：\n${web.map(w => `[W${w.n}] ${w.title} ${w.url}`).join('\n')}`
          const r = await post<{ duplicate?: boolean }>(`/p/${pid}/note`, { text: body, title: `【资料】${text.slice(0, 60)}` })
          save.replaceWith(h('p', { class: 'hint' }, r.duplicate ? '之前已经存过了' : '已存入记忆，树上长出了新叶'))
          if (!r.duplicate && pid === c.pid) await c.refresh()
        }) }, '存入记忆')
        foot.append(save)
      }
    } catch (e) {
      state.hidden = false; state.textContent = (e as Error).name === 'AbortError' ? '已停止' : (e as Error).message
      state.classList.add('over')
    } finally {
      clearInterval(watch); cancelAnimationFrame(raf)
      out.replaceChildren(...marked(c, full, hits, web)); out.classList.remove('typing')
      asking = null; go.textContent = 'AI 搜索'
    }
  }

  q.addEventListener('input', () => { clearTimeout(t); t = window.setTimeout(run, 260) })
  // Arrows walk the results; preventDefault keeps them from also turning the tree.
  box.addEventListener('keydown', e => {
    const at = e.target as HTMLElement, down = e.key === 'ArrowDown'
    if (e.isComposing || (!down && e.key !== 'ArrowUp') || (at !== q && at.parentElement !== list)) return
    e.preventDefault()
    const to = at === q ? (down ? list.firstElementChild : null) : down ? at.nextElementSibling : at.previousElementSibling ?? q
    ;(to as HTMLElement | null)?.focus()
  })
  kind.addEventListener('change', run); who.addEventListener('change', run)
  box.append(h('form', { class: 'ask', onsubmit: (e: Event) => { e.preventDefault(); void ask() } }, q, go),
    h('label', { class: 'net' }, net, demo ? '同时搜索互联网（体验版不可用）' : '同时搜索互联网'), h('div', { class: 'row' }, kind, who), reply, info, list)
  if (arg) { who.value = arg; await run() }
  q.focus()
}

// ---------------------------------------------------------------- portrait
const GROUPS: [keyof Portrait, string][] = [['facts', '事实'], ['traits', '性格'], ['values', '看重'], ['interests', '兴趣'], ['relationships', '关系'], ['habits', '习惯']]
const portrait: Panel = async (c, box, alive) => {
  const draw = async () => {
    const { portrait: p, status: s } = await get<{ portrait: Portrait | null; status: Distill | null }>(`/p/${c.pid}/portrait`)
    if (!alive()) return
    const busy = s?.state === 'running'
    const go = h('button', { type: 'button', disabled: busy || !c.stats.chunks, onclick: act(async () => { await post(`/p/${c.pid}/portrait`); await draw() }) }, p ? '重新生成' : '生成画像')
    box.replaceChildren(
      busy ? h('div', { class: 'job running' }, h('span', { class: 'name' }, '正在生成画像'), h('span', { class: 'step' }, s!.step), h('progress', { max: 1, value: s!.progress })) : '',
      s?.state === 'failed' ? h('p', { class: 'warn' }, '生成失败：' + s.error) : '',
      p ? h('p', { class: 'summary' }, p.summary) : empty(c.stats.chunks ? `让模型通读一批代表性的记忆，归纳出你是怎样的人。每条结论都附原文依据。${c.sys.llm.local ? '全程在这台电脑上处理。' : '这些记忆片段会发送给你设置的云端模型服务。'}` : '先导入一些资料，才能生成画像。'))
    if (p) {
      for (const [k, name] of GROUPS) {
        const xs = p[k] as Claim[]
        if (xs?.length) box.append(h('h3', {}, name), h('ul', { class: 'claims' }, xs.map(x => h('li', {}, x.text, ' ',
          h('button', { type: 'button', class: 'cite', title: '在记忆树上查看依据', onclick: () => { c.sky.highlight(x.evidence); c.open(x.evidence[0]) } }, `依据 ${x.evidence.length}`)))))
      }
      if (p.speaking_style) box.append(h('h3', {}, '说话风格'), h('p', {}, p.speaking_style))
      box.append(h('p', { class: 'hint' }, `读了 ${num(p.total)} 段中的 ${num(p.read)} 段，${clock(p.updated)} 更新`))
    }
    box.append(h('div', { class: 'row' }, go))
    if (busy) setTimeout(() => { if (alive()) draw().catch(e => toast(e.message, true)) }, 1500)
  }
  await draw()
}

// ---------------------------------------------------------------- interview
const interview: Panel = async (c, box, alive) => {
  const draw = async () => {
    const d = await get<Interview>(`/p/${c.pid}/interview`)
    if (!alive()) return
    box.replaceChildren(h('p', { class: 'hint' }, `已回答 ${d.done} / ${d.total}。想到哪答到哪，口述也可以。`), h('progress', { max: d.total, value: d.done }))
    for (const g of d.groups) box.append(h('h3', {}, g.name), ...g.items.map(i => {
      const a = h('textarea', { rows: 4, 'aria-label': i.q, placeholder: i.done ? '再补充一些' : '' })
      return h('details', { class: i.done ? 'question done' : 'question', name: 'q' }, h('summary', {}, i.q), a,
        h('div', { class: 'row end' }, micButton(a), h('button', { type: 'button', onclick: act(async () => {
          if (!a.value.trim()) return
          await post(`/p/${c.pid}/interview`, { q: i.q, a: a.value }); toast('已记住'); await c.refresh(); await draw()
        }) }, '记住')))
    }))
  }
  await draw()
}

// ---------------------------------------------------------------- people
const people: Panel = async (c, box, alive) => {
  const ps = (await get<Person[]>(`/p/${c.pid}/people`)).filter(p => !p.self)
  if (!alive()) return
  if (!ps.length) { box.append(empty('导入聊天记录后，这里会列出和你来往的人。', h('button', { type: 'button', onclick: () => c.show('feed') }, '导入资料'))); return }
  const top = ps[0].count
  box.append(...ps.map(p => h('button', { type: 'button', class: 'person', onclick: () => c.show('search', p.name) },
    h('span', { class: 'name' }, p.name), h('span', { class: 'step' }, `${num(p.count)} 条 · ${day(p.first)} 至 ${day(p.last)}`), h('i', { style: `width:${Math.max(1, p.count / top * 100)}%` }))))
}

// ---------------------------------------------------------------- settings
export function restoreDialog(done: () => Promise<void>) {
  const f = h('input', { type: 'file', accept: '.jarvis', 'aria-label': '备份文件' }), pw = h('input', { type: 'password', autocomplete: 'off' })
  const m = modal('从备份恢复', field('备份文件', f), field('备份密码', pw), h('div', { class: 'row end' }, h('button', { onclick: act(async () => {
    if (!f.files?.[0] || !pw.value) throw new Error('请选择备份文件并填写密码')
    const d = new FormData(); d.append('file', f.files[0]); d.append('password', pw.value)
    await post('/personas/restore', d); m.close(); await done(); toast('已恢复')
  }) }, '恢复')))
}

const settings: Panel = async (c, box, alive) => {
  const s = c.sys.settings, p = c.persona
  const name = h('input', { value: p.name, maxlength: 60 }), alias = h('input', { value: p.aliases.join('、'), placeholder: '微信昵称、英文名' })
  const bio = h('textarea', { rows: 3, maxlength: 2000 }, p.bio), hue = h('input', { type: 'range', min: 0, max: 360, value: p.hue })
  hue.addEventListener('input', () => document.documentElement.style.setProperty('--hue', hue.value))

  const quality = h('select', {}, h('option', { value: 'max' }, '极致'), h('option', { value: 'even' }, '均衡'))
  quality.value = c.sky.pace.quality; quality.addEventListener('change', () => c.sky.setQuality(quality.value as Quality))
  const provider = h('select', {}, h('option', { value: 'openai' }, 'OpenAI 兼容 API（推荐）'), h('option', { value: 'ollama' }, '本机 Ollama'))
  provider.value = s.provider
  const url = h('input', { value: s.base_url, type: 'url' }), key = h('input', { type: 'password', autocomplete: 'off', placeholder: s.api_key ? '已保存，留空则不变' : '填入 API Key' })
  const models = h('datalist', { id: 'models' }), model = h('input', { list: 'models' })
  const vModel = h('input', { list: 'models', value: s.voice_model ?? '', placeholder: '留空则和上面相同' }), vField = field('通话时用的模型', vModel, '开口越快越好：gpt-6.1-terra 又快又稳，gpt-6-luna 差不多快但容易答错，gpt-6.2-sol 想得最深也最慢')
  const fModel = h('input', { list: 'models', value: s.future_model ?? '', placeholder: '留空则和第一项相同' }), fField = field('2030 用的模型', fModel, '看得深比答得快重要：建议 gpt-6.2-sol')
  const warn = h('p', { class: 'hint' }, '对话和画像用到的记忆片段会发送给这个服务。发出前，聊天里出现过的人名、手机号、证件号、银行卡号和邮箱会换成代号，回来再换回；地点、公司和事情本身不会隐藏。照片始终只在本机处理。')
  const keyField = field('API key', key)
  const fill = () => {
    const own = provider.value === 'ollama'
    url.value = own ? s.local_url : s.base_url; model.value = own ? s.local_model : s.model
    models.replaceChildren(...(own ? c.sys.llm.models : c.sys.llm.relay_models).map(m => h('option', { value: m }))); sync()
  }
  const sync = () => {
    let host = ''
    try { host = new URL(url.value).hostname } catch { /* still typing */ }
    warn.hidden = ['127.0.0.1', 'localhost', '[::1]'].includes(host); keyField.hidden = vField.hidden = fField.hidden = provider.value === 'ollama'
  }
  provider.addEventListener('change', fill); url.addEventListener('input', sync); fill()

  const speech = h('select', {}, h('option', { value: 'gemini' }, 'Gemini Charon（低沉·钢铁侠）'), h('option', { value: 'relay' }, '云端语音 API'), h('option', { value: 'local' }, '本机语音（推荐）'))
  speech.value = c.sys.speech.gemini ? 'gemini' : c.sys.speech.relay ? 'relay' : 'local' // what is really in use: without a key the relay is not
  const sUrl = h('input', { value: s.speech_url, type: 'url' }), sKey = h('input', { type: 'password', autocomplete: 'off', placeholder: s.speech_key ? '已保存，留空则不变' : '填入语音服务 API Key' })
  const sVoice = h('select', {}, [...new Set([s.speech_voice, ...c.sys.speech.voices])].map(v => h('option', { value: v }, v)))
  sVoice.value = s.speech_voice

  const voice = h('select', {}, h('option', { value: s.voice }, s.voice)), rate = h('input', { type: 'range', min: 120, max: 320, value: s.speech_rate })
  // Without the voice model only the system voice is left.
  const people = Object.entries(c.sys.speech.people), speaker = h('select', {}, people.map(([id, about]) => h('option', { value: id }, about)), h('option', { value: '' }, '系统声音'))
  speaker.value = people.some(([id]) => id === s.speaker) ? s.speaker : ''
  const relayBox = h('div', { class: 'panel' }, field('地址', sUrl), field('语音 API key', sKey, '和对话模型的密钥分开。没填时先用本机语音'), field('声音', sVoice), h('p', { class: 'hint' }, '说的话和要朗读的文字会发送给这个服务。导入的录音仍在本机识别。'))
  const gKey = h('input', { type: 'password', autocomplete: 'off', placeholder: s.speech_key ? '已保存，留空则不变' : '填入 Gemini API Key' })
  const geminiBox = h('div', { class: 'panel' }, field('Gemini API key', gKey, '声音固定为 Charon。没填或额度用完时退回本机声音'), h('p', { class: 'hint' }, '要朗读的文字会发送给 Google Gemini。导入的录音仍在本机识别。'))
  const sysBox = h('div', { class: 'panel' }, field('系统声音', voice), field('语速', rate))
  const ownBox = h('div', { class: 'panel' }, field('朗读声音', speaker, people.length ? '真人声在本机合成，文字不会离开这台电脑' : '运行 ./jarvis setup 可以装上真人声'), sysBox)
  const syncSpeech = () => { relayBox.hidden = speech.value !== 'relay'; geminiBox.hidden = speech.value !== 'gemini'; ownBox.hidden = !relayBox.hidden && !geminiBox.hidden; sysBox.hidden = speech.value === 'local' && !!speaker.value }
  speech.addEventListener('change', syncSpeech); speaker.addEventListener('change', syncSpeech); syncSpeech()
  const caption = h('input', { type: 'checkbox', checked: s.caption_media })
  const learn = h('input', { type: 'checkbox', checked: s.grow, onchange: () => { void save({ grow: learn.checked }).then(() => toast(learn.checked ? '以后你在对话里说的话会长成叶子' : '不再从对话里记'), e => { learn.checked = !learn.checked; toast(e.message, true) }) } })
  const save = async (b: Partial<Omit<Settings, 'api_key' | 'speech_key'>> & { api_key?: string; speech_key?: string }) => { c.sys.settings = await patch<Settings>('/settings', b) }

  box.append(
    h('h3', {}, '这个人'), field('名字', name), field('在记录里的其他名字', alias, '用来分辨聊天里哪些话是本人说的'), field('自我介绍', bio), field('主色', hue),
    h('div', { class: 'row end' }, h('button', { type: 'button', onclick: act(async () => {
      if (!name.value.trim()) throw new Error('名字不能为空')
      await patch(`/p/${c.pid}`, { name: name.value.trim(), aliases: alias.value.split(/[、,，]/).map(x => x.trim()).filter(Boolean), bio: bio.value, hue: +hue.value })
      await c.reboot(); toast('已保存')
    }) }, '保存')),
    h('h3', {}, '画面'), field('画质', quality, '选「均衡」更安静、更省电，马上生效，只影响这个浏览器'),
    h('h3', {}, '对话模型'), models, field('服务', provider), field('地址', url), warn, field('模型', model), vField, fField, keyField,
    h('div', { class: 'row end' }, h('button', { type: 'button', onclick: act(async () => {
      const u = url.value.trim().replace(/\/+$/, ''), m = model.value.trim()
      await save(provider.value === 'ollama' ? { provider: 'ollama', local_url: u, local_model: m } : { provider: 'openai', base_url: u, model: m, voice_model: vModel.value.trim(), future_model: fModel.value.trim(), ...(key.value ? { api_key: key.value.trim() } : {}) })
      await c.reboot(); c.show('settings')
      const r = await post<{ model: string; voice_model: string; local: boolean; text: string }>('/check/llm')
      toast(`${r.model}${r.voice_model !== r.model ? ` 和 ${r.voice_model}` : ''}（${r.local ? '本机' : '云端'}）：${r.text}`)
    }) }, '保存并测试')),
    h('h3', {}, '对话'), h('label', { class: 'check' }, learn, '把我在对话里说的话长成记忆'),
    h('p', { class: 'hint' }, '只收你自己的原话，不收 JARVIS、2030 和分身说的，每一片都能撤回。私密对话只交给本机模型。'),
    h('h3', {}, '语音'), field('服务', speech), geminiBox, relayBox, ownBox,
    h('label', { class: 'check' }, caption, '导入照片和视频时，用本机模型描述画面'),
    h('div', { class: 'row end' }, h('button', { type: 'button', onclick: act(async () => {
      const gem = speech.value === 'gemini'
      await save({ speech: speech.value as Settings['speech'], speech_voice: gem ? 'Charon' : sVoice.value, ...(gem ? { speech_url: 'https://generativelanguage.googleapis.com' } : { speech_url: sUrl.value.trim().replace(/\/+$/, '') }), ...(people.length ? { speaker: speaker.value } : {}), voice: voice.value, speech_rate: +rate.value, caption_media: caption.checked, ...((gem ? gKey : sKey).value ? { speech_key: (gem ? gKey : sKey).value.trim() } : {}) })
      const r = await post<{ relay: boolean; said: string; text: string }>('/check/speech')
      await c.reboot(); c.show('settings'); c.say(r.said)
      toast(`${r.relay || c.sys.speech.gemini ? '云端' : '本机'}语音可用，听写结果：${r.text || '空'}`)
    }) }, '保存并试听')),
    h('h3', {}, '备份'), h('p', { class: 'hint' }, `${num(c.stats.docs)} 份资料，占用 ${size(c.stats.bytes)}。备份文件用密码加密，忘记密码就打不开。`),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'ghost', onclick: exportDialog }, '导出备份'), h('button', { type: 'button', class: 'ghost', onclick: () => restoreDialog(c.reboot) }, '从备份恢复')),
    h('h3', {}, '删除'), h('button', { type: 'button', class: 'danger', onclick: dropDialog }, `删除「${p.name}」`))

  function exportDialog() {
    const a = h('input', { type: 'password', autocomplete: 'new-password' }), b = h('input', { type: 'password', autocomplete: 'new-password' })
    const m = modal('导出备份', field('设置密码', a), field('再输一次', b), h('div', { class: 'row end' }, h('button', { onclick: act(async () => {
      if (!a.value) throw new Error('请设置密码')
      if (a.value !== b.value) throw new Error('两次输入的密码不一样')
      const href = URL.createObjectURL(await (await raw('POST', `/p/${c.pid}/export`, { password: a.value })).blob())
      h('a', { href, download: `${p.name}.jarvis` }).click()
      setTimeout(() => URL.revokeObjectURL(href), 60000); m.close(); toast('备份已导出')
    }) }, '导出')))
  }
  function dropDialog() {
    const t = h('input', { autocomplete: 'off' })
    const m = modal(`删除「${p.name}」`, h('p', {}, `会永久删除 ${num(c.stats.chunks)} 段记忆、全部对话和画像。没有备份就找不回来。`), field(`输入「${p.name}」确认`, t),
      h('div', { class: 'row end' }, h('button', { class: 'danger', onclick: act(async () => {
        await del(`/p/${c.pid}?confirm=${encodeURIComponent(t.value)}`); forget(c.pid); m.close(); await c.reboot(); toast('已删除')
      }) }, '永久删除')))
  }
  const vs = await get<string[]>('/voices').catch(() => [] as string[])
  if (alive() && vs.length) { voice.replaceChildren(...[...new Set([s.voice, ...vs])].map(v => h('option', { value: v }, v))); voice.value = s.voice }
}

export const PANELS: Record<string, [string, Panel]> = {
  feed: ['导入', feed], timeline: ['时间线', timeline], search: ['AI 搜索', search], people: ['关系', people],
  portrait: ['画像', portrait], interview: ['访谈', interview], settings: ['设置', settings],
}

/** The public showcase: answers API calls inside the page from one fictional persona. No backend, nothing is stored or sent. */
import url from '../demo/data.json?url'
import type { Atlas, Interview, Memory, Person, Stats, System, Turn } from './api'

interface Data { system: System; stats: Stats; people: Person[]; atlas: Atlas; interview: Interview; memories: Memory[] }
const LOCKED = '体验版只能浏览示例数据。安装到自己的电脑后，就能导入和保存'

let loading: Promise<Data> | null = null
const load = (): Promise<Data> => (loading ??= fetch(url).then(r => { if (!r.ok) throw new Error('示例数据加载失败，请刷新重试'); return r.json() }).catch(e => { loading = null; throw e }))
const dialogs: Record<string, Turn[]> = { jarvis: [], twin: [] }
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } })

const STOP = new Set('我的了是在有和你他她它这那都也就不吗呢么什几年平时最近时候哪些怎样一个'.split(''))
/** Two-character pieces of the question, without the ones made only of filler words. */
function pieces(q: string) {
  const out = new Set<string>()
  for (const w of q.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fff]+/g) ?? []) {
    if (/[a-z0-9]/.test(w)) { out.add(w); continue }
    if (w.length === 1) out.add(w)
    for (let i = 0; i + 1 < w.length; i++) if (!(STOP.has(w[i]) && STOP.has(w[i + 1]))) out.add(w.slice(i, i + 2))
  }
  return [...out]
}

function find(d: Data, q: string, k: number, kind?: string | null, person?: string | null): Memory[] {
  const ps = pieces(q)
  const df = new Map(ps.map(p => [p, d.memories.filter(m => m.text.toLowerCase().includes(p)).length]))
  return d.memories
    .filter(m => (!kind || m.kind === kind) && (!person || m.people.includes(person)))
    .map(m => {
      const t = m.text.toLowerCase()
      let s = 0
      for (const p of ps) {
        if (t.includes(p)) s += Math.log(1 + d.memories.length / df.get(p)!)
        if (m.people.some(x => x.includes(p))) s += 2
      }
      return { m, s: s / (1 + Math.log(1 + t.length / 200)) }
    })
    .filter(x => x.s > 0).sort((a, b) => b.s - a.s || (b.m.ts ?? 0) - (a.m.ts ?? 0)).slice(0, k).map(x => x.m)
}

/** The suggested questions share no words with the memories that answer them, so those are named here by a phrase each. */
const ANSWERS: Record<string, string[]> = {
  '我这几年最大的变化是什么？': ['从大厂提了离职', '和苏晚搬到一起住了', '把 CEO 交给了', '开始写第一张专辑'],
  '我答应过自己哪些事还没做到？': ['以后每个月回一次绍兴', '一天最多一杯', '每天早上七点到九点'],
  '最近在忙什么？': ['写完第七首了', '把 CEO 交给了', '开始写第一张专辑'],
  '什么事会让你真正开心？': ['我真正喜欢的是调声音', '第一次觉得做的东西真的有用', '向苏晚求婚'],
  '讲一件你后悔的事': ['这三年陪他的时间加起来不到二十天', '已经一年半没回绍兴'],
}
const known = (d: Data, q: string) => (ANSWERS[q.trim()] ?? []).flatMap(p => d.memories.find(m => m.text.includes(p)) ?? [])

function answer(d: Data, text: string, mode: string, signal?: AbortSignal) {
  const t0 = performance.now(), named = known(d, text), hits = named.length ? named : find(d, text, 5), ms = performance.now() - t0
  const day = (t: number | null) => t ? new Date(t * 1000).toLocaleDateString('zh-CN') : '日期不详'
  const full = hits.length
    ? '体验版没有接入大模型，先把最相关的记忆找给你：\n' + hits.slice(0, 3).map((m, i) => `\n${day(m.ts)}，${m.text.replace(/\s+/g, ' ').slice(0, 72)}${m.text.length > 72 ? '…' : ''} [${i + 1}]`).join('\n')
    : '示例记忆里没有找到相关内容。换个说法试试，比如「第一次约会」或「半马」。'
  const enc = new TextEncoder(), ev = (name: string, v: unknown) => enc.encode(`event: ${name}\ndata: ${JSON.stringify(v)}\n\n`)
  return new Response(new ReadableStream<Uint8Array>({
    async start(c) {
      const wait = (n: number) => new Promise(ok => setTimeout(ok, n))
      try {
        c.enqueue(ev('recall', { hits, ms }))
        await wait(450)
        const first = performance.now() - t0
        for (let i = 0; i < full.length; i += 3) {
          signal?.throwIfAborted()
          c.enqueue(ev('token', full.slice(i, i + 3)))
          await wait(18)
        }
        const ts = Date.now() / 1000
        dialogs[mode]?.push({ id: ts, role: 'user', text, sources: [], ts }, { id: ts + 1, role: 'assistant', text: full, sources: hits.map(m => m.id), ts })
        c.enqueue(ev('done', { first_ms: first }))
        c.close()
      } catch (e) { c.error(e) }
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } })
}

export async function handle(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const d = await load(), u = new URL(path, 'http://demo'), q = u.searchParams, at = u.pathname.replace(/^\/p\/[^/]+/, '')
  const mode = q.get('mode') === 'twin' ? 'twin' : 'jarvis'
  if (method === 'GET') {
    if (at === '/system') return json(d.system)
    if (at === '/stats') return json(d.stats)
    if (at === '/people') return json(d.people)
    if (at === '/atlas') return json(d.atlas)
    if (at === '/interview') return json(d.interview)
    if (at === '/portrait') return json({ portrait: null, status: null })
    if (at === '/dialog') return json(dialogs[mode])
    if (['/jobs', '/docs', '/connectors', '/voices'].includes(at)) return json([])
    if (at.startsWith('/chunk/')) {
      const m = d.memories.find(x => x.id === Number(at.slice(7)))
      return m ? json(m) : json({ detail: '这段记忆已不存在' }, 404)
    }
    if (at === '/search') {
      const t0 = performance.now(), hits = find(d, q.get('q') ?? '', Number(q.get('k') ?? 20), q.get('kind'), q.get('person'))
      return json({ hits, total: d.memories.length, ms: performance.now() - t0 })
    }
    if (at === '/timeline') {
      const before = Number(q.get('before') ?? Infinity), id = Number(q.get('before_id') ?? -1), after = Number(q.get('after') ?? -Infinity)
      return json(d.memories.filter(m => m.ts !== null && m.ts >= after && (m.ts < before || (m.ts === before && m.id < id)))
        .sort((a, b) => b.ts! - a.ts! || b.id - a.id).slice(0, Number(q.get('limit') ?? 60)))
    }
  }
  if (method === 'POST' && at === '/chat') { const b = body as { text: string; mode: string }; return answer(d, b.text, b.mode === 'twin' ? 'twin' : 'jarvis', signal) }
  if (method === 'POST' && at === '/ask') return answer(d, (body as { text: string }).text, 'ask', signal)
  if (method === 'DELETE' && at === '/dialog') { dialogs[mode] = []; return json({ ok: true }) }
  return json({ detail: LOCKED }, 403)
}

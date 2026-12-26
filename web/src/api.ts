export interface Persona { id: string; name: string; bio: string; aliases: string[]; hue: number; created: number }
export interface Settings { provider: 'ollama' | 'openai'; base_url: string; model: string; voice_model?: string; future_model?: string; api_key: boolean; local_url: string; local_model: string; speech: 'relay' | 'gemini' | 'local'; speech_url: string; speech_key: boolean; speech_voice: string; speaker: string; voice: string; speech_rate: number; caption_media: boolean; grow: boolean; active: string }
export interface System { personas: Persona[]; active: string; llm: { ok: boolean; models: string[]; relay_models: string[]; model: string; local: boolean; fallback: boolean }; speech: { relay: boolean; gemini: boolean; quick?: boolean; voices: string[]; people: Record<string, string> }; settings: Settings }
export interface Memory { id: number; doc: number; kind: string; ts: number | null; text: string; offset: number | null; people: string[]; title: string; source: string; thumb: boolean; media: boolean }
export interface Person { name: string; count: number; first: number | null; last: number | null; self: boolean }
export interface Stats { chunks: number; chars: number; first: number | null; last: number | null; docs: number; messages: number; people: number; kinds: Record<string, number>; months: [string, number][]; bytes: number; people_top: Person[]; inbox: string }
/** id, x, y, z, w, cluster, ts, kind */
export type Star = [number, number, number, number, number, number, number | null, number]
export interface Atlas { total: number; kinds?: string[]; /** How many of the last points came after the map was drawn. They are put beside the others, which stay where they are. */ late?: number; base?: [number, number]; clusters: { label: string; count: number; center: number[] }[]; edges: [number, number][]; points: Star[] }
export interface Job { id: string; name: string; state: 'queued' | 'running' | 'done' | 'failed' | 'skipped'; step: string; progress: number; chunks: number; error: string; warnings: string[]; created: number }
export interface Doc { id: number; title: string; kind: string; source: string; added: number; chunks: number; chars: number; private?: number; /** Only in the line that stands for all leaves from conversations. */ leaves?: number; text?: string; chunk?: number }
export interface Claim { text: string; evidence: number[] }
export interface Portrait { summary: string; facts: Claim[]; traits: Claim[]; values: Claim[]; interests: Claim[]; relationships: Claim[]; habits: Claim[]; speaking_style: string; open_questions: string[]; updated: number; read: number; total: number }
export interface Distill { state: 'running' | 'done' | 'failed'; step: string; progress: number; error: string }
export interface Interview { groups: { name: string; items: { q: string; done: boolean }[] }[]; done: number; total: number }
export interface Turn { id: number; role: 'user' | 'assistant'; text: string; sources: number[]; ts: number }
export type Mode = 'jarvis' | 'twin' | 'future'

/** True only in the public showcase build (`npm run build:demo`). */
export const DEMO = import.meta.env.MODE === 'demo'

export const KIND: Record<string, string> = { chat: '聊天', note: '笔记', post: '发帖', voice: '语音', video: '视频', image: '照片', call: '通话', mail: '邮件', event: '日程', contact: '联系人', web: '浏览', interview: '访谈', said: '对话', text: '文本' }

async function fail(r: Response): Promise<never> {
  let msg = `请求失败（${r.status}）`
  try {
    const d = (await r.json()).detail
    if (typeof d === 'string') msg = d
    else if (Array.isArray(d)) msg = '填写有误：' + d.map(x => `${x.loc?.at(-1) ?? ''} ${x.msg}`).join('；')
  } catch { /* the body was not JSON */ }
  throw new Error(msg)
}

export async function raw(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  if (import.meta.env.MODE === 'demo') { const r = await (await import('./demo')).handle(method, path, body, signal); return r.ok ? r : fail(r) }
  const form = body instanceof FormData
  let r: Response
  try {
    r = await fetch('/api' + path, {
      method, signal,
      headers: body && !form ? { 'Content-Type': 'application/json' } : undefined,
      body: form ? body : body ? JSON.stringify(body) : undefined,
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new Error('连不上 JARVIS 后端，确认 ./jarvis start 还在运行')
  }
  return r.ok ? r : fail(r)
}

export const get = async <T>(p: string): Promise<T> => (await raw('GET', p)).json()
export const post = async <T>(p: string, b?: unknown): Promise<T> => (await raw('POST', p, b)).json()
export const patch = async <T>(p: string, b: unknown): Promise<T> => (await raw('PATCH', p, b)).json()
export const del = async <T>(p: string): Promise<T> => (await raw('DELETE', p)).json()

export const chat = (pid: string, text: string, mode: Mode, signal: AbortSignal, voice = false) => events(`/p/${pid}/chat`, { text, mode, voice }, signal)

/** POST and yield the server-sent events that come back. */
export async function* events(path: string, body: unknown, signal: AbortSignal): AsyncGenerator<[string, any]> {
  const r = await raw('POST', path, body, signal)
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buf = ''
  while (true) {
    const { value, done } = await reader.read()
    if (done) return
    buf += value
    let cut: number
    while ((cut = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, cut)
      buf = buf.slice(cut + 2)
      const ev = /^event: (.*)$/m.exec(block), data = /^data: (.*)$/m.exec(block)
      if (ev && data) yield [ev[1], JSON.parse(data[1])]
    }
  }
}

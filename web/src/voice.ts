import { raw } from './api'
import { open } from './device'
import { Pcm } from './echo'
import { pieces } from './pieces'

let ctx: AudioContext | null = null
/** True while the microphone is open. */
export let listening = false
export const audio = () => (ctx ??= new AudioContext())
const wait = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms))

/** A context that really runs. When the sound device changes (a headset, a call that ends) the browser can leave the old one
 *  asleep for good, and resume() then never answers: it is thrown away and a new one takes its place. */
export async function awake(): Promise<AudioContext> {
  for (let i = 0; i < 3; i++) {
    const c = audio()
    if (c.state !== 'running') await Promise.race([c.resume().catch(() => {}), wait(800)])
    if ((c.state as string) === 'running') return c
    renew(c)
  }
  throw new Error('浏览器没有放行声音，点一下页面再试')
}
function renew(c: AudioContext) { if (ctx === c) { ctx = null; void c.close().catch(() => {}) } }

function level(an: AnalyserNode, buf: Float32Array<ArrayBuffer>) {
  an.getFloatTimeDomainData(buf)
  let s = 0
  for (const x of buf) s += x * x
  return Math.sqrt(s / buf.length)
}

/** One sentence: its sound arrives in pieces, or at once from a voice that sends a file. */
class Clip {
  parts: AudioBuffer[] = []
  done = false
  error: Error | null = null
  private wake: () => void = () => {}

  constructor(text: string, signal: AbortSignal) {
    this.load(text, signal).catch(e => { this.error = e as Error }).finally(() => { this.done = true; this.wake() })
  }
  private async load(text: string, signal: AbortSignal) {
    const r = await raw('POST', '/tts', { text }, signal), rate = /^audio\/pcm;\s*rate=(\d+)/.exec(r.headers.get('content-type') ?? '')
    if (!rate) { const b = await r.arrayBuffer(); if (b.byteLength) this.add(await audio().decodeAudioData(b)); return }
    const from = r.body!.getReader(), pcm = new Pcm()
    for (;;) {
      const { value, done } = await from.read()
      if (done) return
      const x = pcm.take(value)
      if (!x.length) continue
      const buf = new AudioBuffer({ length: x.length, sampleRate: +rate[1], numberOfChannels: 1 })
      buf.copyToChannel(x, 0); this.add(buf)
    }
  }
  private add(b: AudioBuffer) { this.parts.push(b); this.wake() }
  /** Until there is more, or `ms` have passed. */
  more(ms: number) { return new Promise<void>(ok => { const t = setTimeout(ok, ms); this.wake = () => { clearTimeout(t); ok() } }) }
}

/** Speaks an answer sentence by sentence while it is still being written. */
export class Speaker {
  onlevel: (v: number) => void = () => {}
  onerror: (e: Error) => void = () => {}
  onspeak: (on: boolean) => void = () => {}
  /** Read an answer in few long pieces once it is complete: for voices that count requests. */
  whole = false
  private buf = ''
  private gen = 0
  private begun = false
  private tail: Promise<void> = Promise.resolve()
  private nodes = new Set<AudioBufferSourceNode>()
  private playing = false
  private abort = new AbortController()

  /** Audible right now. */
  get on() { return this.playing }
  /** Sentences that are still to be read. */
  left = 0
  /** How loud the loudspeaker is, before the room and the microphone. */
  out = 0
  /** The last words he spoke, to know them when they come back as an echo. */
  said = ''

  push(t: string) {
    this.buf += t
    if (this.whole) return
    let m: RegExpExecArray | null
    // The first words may end at a comma: he starts to speak sooner.
    while ((m = (this.begun ? /^[\s\S]{4,}?[。！？!?\n]+/ : /^[\s\S]{4,}?[。！？!?\n]+|^[\s\S]{9,}?[，；：]/).exec(this.buf))) { this.begun = true; this.buf = this.buf.slice(m[0].length); this.say(m[0]) }
  }
  /** Read one fixed line with the saved voice. */
  line(t: string) { this.stop(); this.say(t) }
  flush() { const t = this.buf; this.buf = ''; this.begun = false; for (const p of this.whole ? pieces(t) : [t]) this.say(p) }
  stop() {
    this.gen++; this.buf = ''; this.begun = false; this.left = 0; this.abort.abort(); this.abort = new AbortController()
    this.hush()
    this.tail = Promise.resolve(); this.onlevel(0); this.onspeak(false)
  }
  private say(s: string) {
    const text = s.replace(/\[[\d\s,，、]+\]/g, '').replace(/[*#`_]/g, '').trim().slice(0, 600), gen = this.gen
    if (!/[\p{L}\p{N}]/u.test(text)) return
    // Fetch right away, play in order.
    const clip = new Clip(text, this.abort.signal)
    this.left++
    this.tail = this.tail.then(async () => {
      if (gen !== this.gen) return
      try {
        // Twice at most: when the sound device dies in mid-sentence, the sentence is said again on a new one.
        if (!await this.play(clip, text, gen) && gen === this.gen && !await this.play(clip, text, gen) && gen === this.gen) throw new Error('声音设备没有反应')
        if (gen === this.gen && !--this.left) this.onspeak(false)
      } catch (e) {
        if (gen === this.gen) { this.stop(); this.onerror(e as Error) }
      }
    })
  }
  private hush() {
    for (const n of this.nodes) { n.onended = null; try { n.stop() } catch { /* never started */ } n.disconnect() }
    this.nodes.clear(); this.playing = false; this.out = 0
  }
  /** False when the sound device stood still. */
  private async play(clip: Clip, text: string, gen: number): Promise<boolean> {
    while (!clip.parts.length && !clip.done) await clip.more(1000)
    if (gen !== this.gen) return true
    if (clip.error) throw clip.error
    if (!clip.parts.length) return true
    const c = await awake()
    if (gen !== this.gen) return true
    const an = c.createAnalyser(), data = new Float32Array(an.fftSize)
    an.connect(c.destination)
    this.playing = true; this.said = (this.said + text).slice(-400); this.onspeak(true)
    let at = 0, next = 0, clock = c.currentTime, moved = performance.now(), fine = true
    while (gen === this.gen) {
      for (; next < clip.parts.length; next++) {
        const src = c.createBufferSource(), buf = src.buffer = clip.parts[next]
        at = Math.max(at, c.currentTime + 0.03)
        src.connect(an); src.onended = () => this.nodes.delete(src)
        this.nodes.add(src); src.start(at); at += buf.duration
      }
      if (clip.done && c.currentTime >= at) break
      await clip.more(clip.done ? Math.min(50, Math.max(4, (at - c.currentTime) * 1000)) : 50)
      if (gen !== this.gen) break
      this.out = level(an, data); this.onlevel(Math.min(1, this.out * 6))
      const now = performance.now()
      if (c.currentTime !== clock) { clock = c.currentTime; moved = now }
      else if (now - moved > 1500) { fine = false; renew(c); break }
    }
    an.disconnect()
    if (gen !== this.gen) return true
    this.hush(); this.onlevel(0); this.onspeak(false)
    if (fine && clip.error) throw clip.error
    return fine
  }
}

export interface Recording { stop(): void; ended: Promise<void>; text: Promise<string> }

/** Record until stop() or until the speaker falls silent, then turn it into text. */
export async function record(onlevel: (v: number) => void, autoStop = true): Promise<Recording> {
  const mic = await open('audio', { echoCancellation: true, noiseSuppression: true })
  let c: AudioContext
  try { c = await awake() } catch (e) { mic.getTracks().forEach(t => t.stop()); throw e }
  const src = c.createMediaStreamSource(mic), an = c.createAnalyser(), data = new Float32Array(an.fftSize)
  src.connect(an)
  const rec = new MediaRecorder(mic), parts: Blob[] = [], began = performance.now()
  let heard = false, quiet = began
  listening = true
  const stop = () => { if (rec.state !== 'inactive') rec.stop() }
  const timer = setInterval(() => {
    const v = level(an, data), now = performance.now()
    onlevel(Math.min(1, v * 8))
    if (v > 0.015) { heard = true; quiet = now }
    if (autoStop && (now - began > 60000 || (heard ? now - quiet > 900 : now - began > 8000))) stop()
  }, 60)
  rec.ondataavailable = e => { if (e.data.size) parts.push(e.data) }
  const text = new Promise<string>((ok, no) => {
    rec.onstop = async () => {
      listening = false; clearInterval(timer); src.disconnect(); onlevel(0)
      mic.getTracks().forEach(t => t.stop())
      if (!heard) return ok('')
      const f = new FormData()
      f.append('file', new Blob(parts, { type: rec.mimeType }), 'voice')
      try { ok((await (await raw('POST', '/transcribe', f)).json()).text.trim()) } catch (e) { no(e) }
    }
  })
  const ended = new Promise<void>(ok => rec.addEventListener('stop', () => ok()))
  rec.start(250)
  return { stop, ended, text }
}

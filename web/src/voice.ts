import { raw } from './api'
import { pieces } from './pieces'

let ctx: AudioContext | null = null
/** True while the microphone is open. */
export let listening = false
export const audio = () => (ctx ??= new AudioContext())

function level(an: AnalyserNode, buf: Float32Array<ArrayBuffer>) {
  an.getFloatTimeDomainData(buf)
  let s = 0
  for (const x of buf) s += x * x
  return Math.sqrt(s / buf.length)
}

const fetchSpeech = (text: string, signal?: AbortSignal) => raw('POST', '/tts', { text }, signal).then(r => r.arrayBuffer()).then(b => audio().decodeAudioData(b))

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
  private node: AudioBufferSourceNode | null = null
  private abort = new AbortController()

  /** Audible right now. */
  get on() { return !!this.node }
  /** Sentences that are still to be read. */
  left = 0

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
    this.node?.stop(); this.node = null
    this.tail = Promise.resolve(); this.onlevel(0); this.onspeak(false)
  }
  private say(s: string) {
    const text = s.replace(/\[[\d\s,，、]+\]/g, '').replace(/[*#`_]/g, '').trim().slice(0, 600), gen = this.gen
    if (!/[\p{L}\p{N}]/u.test(text)) return
    // Fetch right away, play in order.
    const wav = fetchSpeech(text, this.abort.signal)
    wav.catch(() => {}); this.left++
    this.tail = this.tail.then(async () => {
      if (gen !== this.gen) return
      try {
        const buf = await wav
        if (gen === this.gen) await this.play(buf)
        if (gen === this.gen && !--this.left) this.onspeak(false)
      } catch (e) {
        if (gen === this.gen) { this.stop(); this.onerror(e as Error) }
      }
    })
  }
  private async play(buf: AudioBuffer) {
    const c = audio()
    await c.resume()
    const src = c.createBufferSource(), an = c.createAnalyser(), data = new Float32Array(an.fftSize)
    src.buffer = buf
    src.connect(an).connect(c.destination)
    this.node = src; this.onspeak(true)
    const timer = setInterval(() => this.onlevel(Math.min(1, level(an, data) * 6)), 50)
    await new Promise<void>(ok => { src.onended = () => ok(); src.start() })
    clearInterval(timer)
    if (this.node === src) { this.node = null; this.onlevel(0); this.onspeak(false) }
  }
}

export interface Recording { stop(): void; ended: Promise<void>; text: Promise<string> }

/** Record until stop() or until the speaker falls silent, then turn it into text. */
export async function record(onlevel: (v: number) => void, autoStop = true): Promise<Recording> {
  if (!navigator.mediaDevices) throw new Error('这个浏览器不能使用麦克风')
  let mic: MediaStream
  try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }) }
  catch { throw new Error('没有麦克风权限，请在浏览器地址栏左侧允许') }
  const c = audio()
  await c.resume()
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
    if (autoStop && (now - began > 60000 || (heard ? now - quiet > 1500 : now - began > 8000))) stop()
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

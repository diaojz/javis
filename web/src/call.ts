import { raw } from './api'
import { open } from './device'
import { Vad, wav } from './vad'

const RATE = 16000

/** A phone call: the microphone stays open, every sentence is turned into text by itself, and talking interrupts. */
export class Call {
  on = false
  /** Somebody started to talk. */
  onstart: () => void = () => {}
  /** What was said; '' when it was only noise. `over`: it began while JARVIS was speaking. */
  onsay: (text: string, over: boolean) => void = () => {}
  onlevel: (v: number) => void = () => {}
  onerror: (e: Error) => void = () => {}
  onend: () => void = () => {}
  /** Is JARVIS audible right now? */
  over: () => boolean = () => false
  /** How loud is he? */
  out: () => number = () => 0
  /** Write a sentence down before the silence that ends it is over. Only for a quick recogniser on this machine: a pause
   *  for breath makes it work in vain. */
  early = false
  private ahead: { text: Promise<string>; stop: AbortController } | null = null
  private cut = false
  private spoke = -1e9
  private vad = new Vad()
  private ctx: AudioContext | null = null
  private mic: MediaStream | null = null
  private kept: Float32Array[] = []
  private waiting = 0
  private gen = 0
  private tail: Promise<void> = Promise.resolve()

  /** Still talking, or words are still being written down. */
  get busy() { return this.vad.talking || this.waiting > 0 }

  async start() {
    const gen = ++this.gen
    const mic = await open('audio', { echoCancellation: true, noiseSuppression: true, autoGainControl: true })
    const ctx = new AudioContext({ sampleRate: RATE })
    try {
      await ctx.audioWorklet.addModule('/mic-worklet.js')
      const node = new AudioWorkletNode(ctx, 'mic', { numberOfOutputs: 0 })
      node.port.onmessage = e => { if (gen === this.gen) this.hear(e.data) }
      ctx.createMediaStreamSource(mic).connect(node)
      await ctx.resume()
    } catch (e) { mic.getTracks().forEach(t => t.stop()); void ctx.close(); throw e }
    if (gen !== this.gen) { mic.getTracks().forEach(t => t.stop()); void ctx.close(); return }
    this.ctx = ctx; this.mic = mic; this.vad = new Vad(); this.kept = []; this.waiting = 0; this.on = true
    mic.getTracks()[0].onended = () => { if (gen === this.gen) { this.stop(); this.onerror(new Error('麦克风断开了')) } }
  }

  stop() {
    this.gen++
    this.mic?.getTracks().forEach(t => t.stop()); void this.ctx?.close()
    this.mic = this.ctx = null; this.kept = []; this.forget()
    if (this.on) { this.on = false; this.onlevel(0); this.onend() }
  }

  private hear(f: Float32Array) {
    let s = 0
    for (const x of f) s += x * x
    const now = performance.now()
    if (this.over()) this.spoke = now
    // Between two sentences, and while the room still rings, he counts as speaking.
    const over = now - this.spoke < 600, v = Math.sqrt(s / f.length), did = this.vad.feed(v, over, this.out())
    this.kept.push(f)
    if (this.vad.talking) this.onlevel(Math.min(1, v * 8))
    if (!did && this.early) {
      if (!this.vad.still) this.forget()               // he went on: the half sentence is worth nothing
      else if (this.vad.still === 7 && !this.ahead) { const stop = new AbortController(); this.ahead = { text: this.text(this.kept, stop.signal), stop } }
    }
    if (did === 'start') { this.cut = over; this.onstart() }
    else if (did) {
      this.onlevel(0)
      const said = this.kept; this.kept = []
      if (did === 'end') this.write(said, this.cut)
      else if (!this.waiting) this.onsay('', this.cut)
    } else if (!this.vad.talking && this.kept.length > 16) this.kept.shift()       // half a second from before the first word
  }

  private forget() { this.ahead?.stop.abort(); this.ahead = null }

  private text(frames: Float32Array[], signal?: AbortSignal): Promise<string> {
    const form = new FormData()
    form.append('file', new Blob([wav(frames, RATE)], { type: 'audio/wav' }), 'voice.wav')
    const text = raw('POST', '/transcribe?call=1', form, signal).then(r => r.json()).then(d => String(d.text).trim())
    text.catch(() => {})
    return text
  }

  private write(frames: Float32Array[], over: boolean) {
    const gen = this.gen, ahead = this.ahead?.text
    this.ahead = null
    this.waiting++
    const text = ahead ? ahead.catch(() => this.text(frames)) : this.text(frames)
    text.catch(() => {})
    this.tail = this.tail.then(async () => {
      let t = ''
      try { t = await text } catch (e) { if (gen === this.gen) this.onerror(e as Error) }
      if (gen !== this.gen) return
      this.waiting--; this.onsay(t, over)
    })
  }
}

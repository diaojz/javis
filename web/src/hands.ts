import type { HandLandmarker } from '@mediapipe/tasks-vision'
import { open } from './device'
import { Recognizer, SURE } from './gesture'
import type { P, Reading } from './gesture'

interface Found { t: number; hands: P[][]; world?: P[][] }
/** Milliseconds between looks: with a hand in view, and after a while without one. */
const BUSY = 1000 / 30, QUIET = 125
/** Twice as often where the camera can and a look costs less than this (ms): surer pinches, less delay. */
const SWIFT = 1000 / 60, CHEAP = 12

/** Camera and hand model only. Frames stay in this page; landmarks go to the Recognizer, results to the page. */
export class Hands {
  private look: ((t: number, b?: ImageBitmap) => Promise<Found | null>) | null = null
  /** A copy of the picture on the video now; only where the model has its own thread. */
  private grab: (() => Promise<ImageBitmap>) | null = null
  private cam: MediaStream | null = null
  private recognizer = new Recognizer()
  private speaking = ''
  private seen = 0
  private tuning: ((ratio: number | null) => void) | null = null
  /** Where the model runs, for diagnosis. */
  where = ''
  /** Milliseconds one look takes, and how many were taken. */
  cost = 0; looks = 0

  constructor(private video: HTMLVideoElement, private onreading: (r: Reading) => void, private onstate: (s: string) => void) {
    try { const p = JSON.parse(localStorage.getItem('pinch') ?? 'null') as [number, number] | null; if (p) this.recognizer.tune(p[0], p[1]) } catch { /* keep the defaults */ }
  }

  get on() { return !!this.cam }
  cancel() { this.recognizer.cancel() }
  /** How much more than usual the hand must move to turn this pinch into a drag. */
  firm(k: number) { this.recognizer.firm = k }

  async start() {
    this.cam = await open('video', { width: 640, height: 480, frameRate: { ideal: 60, max: 60 }, facingMode: 'user' })
    const mine = this.cam
    try {
      this.look ??= await this.inWorker().catch(e => { console.warn('手势模型改在页面线程运行：', e); return this.inPage() })
      this.video.srcObject = this.cam; this.video.muted = true      // the attribute alone does not count once the page runs
      await this.video.play()
    } catch (e) { this.stop(); throw new Error('手势模型启动失败：' + (e as Error).message) }
    this.recognizer.reset(); this.seen = performance.now()
    this.onstate('把手放到镜头前')
    let last = 0, sent = 0, frame = -1, asking = false
    /** The newest picture that came while the model was busy, and when it came. */
    let kept: { t: number; b: ImageBitmap } | null = null
    const v = this.video as HTMLVideoElement & { requestVideoFrameCallback?: (f: () => void) => number }
    const again = () => { if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(loop); else requestAnimationFrame(loop) }
    const pause = (now: number) => now - this.seen > 2000 ? QUIET : this.looks > 30 && this.cost < CHEAP ? SWIFT : BUSY
    /** Ask about the picture that came at `t`: the one on the video now, or the one that was kept. */
    const ask = (t: number, b?: ImageBitmap) => {
      const from = performance.now()
      last = from; sent = t; asking = true
      this.look!(t, b).then(r => { this.cost += (performance.now() - from - this.cost) * (this.looks++ ? 0.1 : 1); if (r && this.cam === mine) this.take(r) }).catch(e => console.warn(e)).finally(() => {
        asking = false
        const k = kept, now = performance.now()
        kept = null
        // A look that took longer than a frame: the next picture is here already, and waiting for one more would halve the looks.
        if (k) { if (this.cam === mine && !document.hidden && now - last >= pause(now) - 6) ask(k.t, k.b); else k.b.close() }
      })
    }
    const loop = () => {
      if (this.cam !== mine) return
      again()
      const now = performance.now()
      if (document.hidden || v.readyState < 2 || v.currentTime === frame) return
      if (asking) {
        // Never queue frames: a late answer about an old picture is worse than none. Only the newest one waits.
        if (!this.grab) return
        frame = v.currentTime
        this.grab().then(b => { if (this.cam !== mine || !asking || now <= sent || (kept && kept.t > now)) b.close(); else { kept?.b.close(); kept = { t: now, b } } }, () => {})
        return
      }
      if (now - last < pause(now) - 6) return
      frame = v.currentTime
      ask(now)
    }
    again()
  }

  private take(f: Found) {
    if (f.hands.length) this.seen = f.t
    const v = this.video, r = this.recognizer.read(f.t, f.hands, v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 4 / 3, f.world)
    if (this.tuning) { this.tuning(this.recognizer.ratio); r.events = [{ t: 'away' }]; r.cursor = null }
    this.onreading(r)
    this.say(r)
  }

  /** Its own thread and its own GPU context. */
  private async inWorker() {
    const w = new Worker(new URL('./hands.worker.ts', import.meta.url), { type: 'module' })
    let answer: ((m: { ready?: boolean; error?: string } & Partial<Found>) => void) | null = null
    w.onmessage = e => answer?.(e.data)
    const call = (m: unknown, move: Transferable[], ms: number) => new Promise<Found | null>((ok, no) => {
      const late = setTimeout(() => { answer = null; no(new Error('没有响应')) }, ms)
      answer = d => { clearTimeout(late); answer = null; if (d.error) no(new Error(d.error)); else ok(d.hands ? d as Found : null) }
      w.onerror = e => { clearTimeout(late); no(new Error(e.message || '无法启动')) }
      w.postMessage(m, move)
    })
    try { await call({ base: new URL(import.meta.env.BASE_URL + 'mp', location.href).href }, [], 20000) } catch (e) { w.terminate(); throw e }
    this.where = 'worker'
    this.grab = () => createImageBitmap(this.video)
    return async (t: number, held?: ImageBitmap) => { const b = held ?? await createImageBitmap(this.video); return call({ frame: b, t }, [b], 4000) }
  }
  /** For browsers that cannot do that. */
  private async inPage() {
    const { FilesetResolver, HandLandmarker: H } = await import('@mediapipe/tasks-vision'), base = import.meta.env.BASE_URL + 'mp'
    const m: HandLandmarker = await H.createFromOptions(await FilesetResolver.forVisionTasks(base), { baseOptions: { modelAssetPath: `${base}/hand_landmarker.task`, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2, ...SURE })
    this.where = 'page'
    return async (t: number) => { const r = m.detectForVideo(this.video, t); return { t, hands: r.landmarks, world: r.worldLandmarks } }
  }

  /** Measure this hand, open and then pinched. True when it worked; the result is kept in this browser. */
  async calibrate(show: (step: 'open' | 'shut', k: number) => void, stop: AbortSignal) {
    const measure = (step: 'open' | 'shut') => new Promise<number>(done => {
      const got: number[] = []
      let skip = 20                                       // time to read the line and take the pose
      show(step, 0)
      this.tuning = r => { if (r === null) return; if (skip-- > 0) return; got.push(r); show(step, got.length / 30); if (got.length >= 30) done(got.sort((a, b) => a - b)[15]) }
      stop.addEventListener('abort', () => done(NaN), { once: true })
    })
    const open = await measure('open'), shut = stop.aborted ? NaN : await measure('shut')
    this.tuning = null; this.recognizer.reset()
    const ok = this.recognizer.tune(open, shut)
    if (ok) localStorage.setItem('pinch', JSON.stringify([open, shut]))
    return ok
  }

  stop() {
    this.cam?.getTracks().forEach(t => t.stop())
    this.cam = null; this.video.srcObject = null; this.speaking = ''
    this.onreading({ mode: 'none', lost: false, hands: 0, far: false, squeeze: 0, cursor: null, events: [{ t: 'drop' }, { t: 'away' }] })
  }

  /** Say what the hand can do right now, not what the program thinks. */
  private say(r: Reading) {
    const s = r.lost ? '没看到手，保持一下…'
      : !r.hands ? '把手举到镜头前'
      : r.far ? '离镜头近一点'
      : r.mode === 'pinch' ? '松开是点击，移动是拖动'
      : r.mode === 'drag' ? '拖动中，松开手指结束'
      : r.mode === 'zoom' ? '双手拉开放大，合拢缩小，一起移动是旋转'
      : '移动手来瞄准，捏一下点击'
    if (s !== this.speaking) { this.speaking = s; this.onstate(s) }
  }
}

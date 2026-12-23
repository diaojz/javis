import type { HandLandmarker } from '@mediapipe/tasks-vision'
import { Recognizer } from './gesture'
import type { P, Reading } from './gesture'

const LABEL: Record<string, string> = { point: '指向', pinch: '捏合', turn: '旋转', zoom: '缩放', pull: '展开 / 收起', fourth: '第四维', back: '返回', swipe: '换主题', gather: '回到总览', bloom: '张开，打开记忆', clench: '握拳，关闭', cross: '双手比 X，关闭' }
interface Found { t: number; hands: P[][]; world?: P[][] }
/** Milliseconds between looks: with a hand in view, and after a while without one. */
const BUSY = 1000 / 30, QUIET = 125

/** Camera and hand model only. Frames stay in this page; landmarks go to the Recognizer, results to the page. */
export class Hands {
  private look: ((t: number) => Promise<Found | null>) | null = null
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
  set open(v: boolean) { this.recognizer.open = v }
  set picked(v: boolean) { this.recognizer.picked = v }
  set card(v: boolean) { this.recognizer.card = v }
  get card() { return this.recognizer.card }
  cancel() { this.recognizer.cancel() }

  async start() {
    try { this.cam = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, frameRate: { ideal: 30, max: 30 }, facingMode: 'user' } }) }
    catch { throw new Error('没有摄像头权限，请在浏览器地址栏左侧允许') }
    const mine = this.cam
    try {
      this.look ??= await this.inWorker().catch(e => { console.warn('手势模型改在页面线程运行：', e); return this.inPage() })
      this.video.srcObject = this.cam
      await this.video.play()
    } catch (e) { this.stop(); throw new Error('手势模型启动失败：' + (e as Error).message) }
    this.recognizer.reset(); this.seen = performance.now()
    this.onstate('把手放到镜头前')
    let last = 0, frame = -1, asking = false
    const v = this.video as HTMLVideoElement & { requestVideoFrameCallback?: (f: () => void) => number }
    const again = () => { if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(loop); else requestAnimationFrame(loop) }
    const loop = () => {
      if (this.cam !== mine) return
      again()
      const now = performance.now(), wait = now - this.seen > 2000 ? QUIET : BUSY
      // Never queue frames: a late answer about an old picture is worse than none.
      if (asking || document.hidden || now - last < wait - 6 || v.readyState < 2 || v.currentTime === frame) return
      last = now; frame = v.currentTime; asking = true
      this.look!(now).then(r => { this.cost += (performance.now() - now - this.cost) * (this.looks++ ? 0.1 : 1); if (r && this.cam === mine) this.take(r) }).catch(e => console.warn(e)).finally(() => { asking = false })
    }
    again()
  }

  private take(f: Found) {
    if (f.hands.length) this.seen = f.t
    const v = this.video, r = this.recognizer.read(f.t, f.hands, v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : 4 / 3, f.world)
    if (this.tuning) { this.tuning(this.recognizer.ratio); r.events = []; r.cursor = null }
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
    return async (t: number) => { const b = await createImageBitmap(this.video); return call({ frame: b, t }, [b], 4000) }
  }
  /** For browsers that cannot do that. */
  private async inPage() {
    const { FilesetResolver, HandLandmarker: H } = await import('@mediapipe/tasks-vision'), base = import.meta.env.BASE_URL + 'mp'
    const m: HandLandmarker = await H.createFromOptions(await FilesetResolver.forVisionTasks(base), { baseOptions: { modelAssetPath: `${base}/hand_landmarker.task`, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2 })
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
    this.onreading({ mode: 'none', stage: 'none', progress: 0, hands: [], cursor: null, events: [{ t: 'away' }, { t: 'drop' }] })
  }

  /** Three-state feedback: sensing (recognising), active (acting), lost (hand gone, holding still for a moment). */
  private say(r: Reading) {
    let s: string
    if (!r.hands.length) s = this.card ? '张开手再握拳，或双手比 X，关闭卡片' : '把手放到镜头前；指住一个点选中它，握拳再张开打开它'
    else if (r.stage === 'lost') s = '没看到手，保持一下…'
    else if (r.mode === 'none') s = '看到了手'
    else if (r.stage === 'sensing') s = `识别中：${LABEL[r.mode] ?? r.mode}`
    else s = `已生效：${LABEL[r.mode] ?? r.mode}`
    if (s !== this.speaking) { this.speaking = s; this.onstate(s) }
  }
}

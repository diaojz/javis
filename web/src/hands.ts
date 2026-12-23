import type { HandLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision'
import { Recognizer } from './gesture'
import type { Reading } from './gesture'

const LABEL: Record<string, string> = { point: '指向', pinch: '捏合', turn: '旋转', zoom: '缩放', pull: '拆解 / 复位', fourth: '第四维', back: '返回' }

/** Camera and hand model only. Frames stay in this page; landmarks go to the Recognizer, results to the page. */
export class Hands {
  private model: HandLandmarker | null = null
  private cam: MediaStream | null = null
  private raf = 0
  private recognizer = new Recognizer()
  private speaking = ''

  constructor(private video: HTMLVideoElement, private onreading: (r: Reading) => void, private onstate: (s: string) => void) {}

  get on() { return !!this.cam }
  set open(v: boolean) { this.recognizer.open = v }
  cancel() { this.recognizer.cancel() }

  async start() {
    try { this.cam = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' } }) }
    catch { throw new Error('没有摄像头权限，请在浏览器地址栏左侧允许') }
    try {
      if (!this.model) {
        const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision')
        const base = import.meta.env.BASE_URL + 'mp'
        this.model = await HandLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(base), {
          baseOptions: { modelAssetPath: `${base}/hand_landmarker.task`, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2,
        })
      }
      this.video.srcObject = this.cam
      await this.video.play()
    } catch (e) { this.stop(); throw new Error('手势模型启动失败：' + (e as Error).message) }
    this.recognizer.reset()
    this.onstate('把手放到镜头前')
    let seen = -1
    const loop = () => {
      if (!this.cam) return
      this.raf = requestAnimationFrame(loop)
      if (this.video.currentTime === seen || this.video.readyState < 2) return
      seen = this.video.currentTime
      const now = performance.now()
      const res = this.model!.detectForVideo(this.video, now)
      const aspect = this.video.videoWidth && this.video.videoHeight ? this.video.videoWidth / this.video.videoHeight : 4 / 3
      const r = this.recognizer.read(now, res.landmarks.map(l => l.map((p: NormalizedLandmark) => ({ x: p.x, y: p.y, z: p.z }))), aspect)
      this.onreading(r)
      this.say(r)
    }
    loop()
  }

  stop() {
    cancelAnimationFrame(this.raf)
    this.cam?.getTracks().forEach(t => t.stop())
    this.cam = null; this.video.srcObject = null; this.speaking = ''
  }

  /** Three-state feedback: sensing (recognising), active (acting), lost (hand gone, holding still for a moment). */
  private say(r: Reading) {
    let s: string
    if (!r.hands.length) s = '把手放到镜头前；食指指向操作，捏合拖动旋转，双掌拉合拆解'
    else if (r.stage === 'lost') s = '没看到手，保持一下…'
    else if (r.mode === 'none') s = '看到了手'
    else if (r.stage === 'sensing') s = `识别中：${LABEL[r.mode] ?? r.mode}`
    else s = `已生效：${LABEL[r.mode] ?? r.mode}`
    if (s !== this.speaking) { this.speaking = s; this.onstate(s) }
  }
}

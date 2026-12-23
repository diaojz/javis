import type { HandLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision'
import type { Galaxy } from './galaxy'

const dist = (a: NormalizedLandmark, b: NormalizedLandmark) => Math.hypot(a.x - b.x, a.y - b.y)

/** Pinch to turn, two pinches to zoom, fist to turn the fourth dimension. Frames stay in this page. */
export class Hands {
  private model: HandLandmarker | null = null
  private cam: MediaStream | null = null
  private raf = 0
  private prev: { mode: string; x: number; y: number; d: number } | null = null
  constructor(private video: HTMLVideoElement, private sky: Galaxy, private onstate: (s: string) => void) {}

  get on() { return !!this.cam }

  async start() {
    try { this.cam = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' } }) }
    catch { throw new Error('没有摄像头权限，请在浏览器地址栏左侧允许') }
    try {
      if (!this.model) {
        const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision')
        this.model = await HandLandmarker.createFromOptions(await FilesetResolver.forVisionTasks('/mp'), {
          baseOptions: { modelAssetPath: '/mp/hand_landmarker.task', delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2,
        })
      }
      this.video.srcObject = this.cam
      await this.video.play()
    } catch (e) { this.stop(); throw new Error('手势模型启动失败：' + (e as Error).message) }
    this.onstate('把手放到镜头前')
    let seen = -1
    const loop = () => {
      if (!this.cam) return
      this.raf = requestAnimationFrame(loop)
      if (this.video.currentTime === seen || this.video.readyState < 2) return
      seen = this.video.currentTime
      this.read(this.model!.detectForVideo(this.video, performance.now()).landmarks)
    }
    loop()
  }

  stop() {
    cancelAnimationFrame(this.raf)
    this.cam?.getTracks().forEach(t => t.stop())
    this.cam = null; this.prev = null; this.video.srcObject = null
  }

  private read(hands: NormalizedLandmark[][]) {
    const palm = (l: NormalizedLandmark[]) => dist(l[0], l[9]) || 1e-3
    const pinch = hands.filter(l => dist(l[4], l[8]) / palm(l) < 0.32)
    const fist = hands.find(l => [8, 12, 16, 20].every(i => dist(l[i], l[0]) < dist(l[i - 2], l[0])))
    let now: typeof this.prev = null
    if (pinch.length === 2) now = { mode: 'zoom', x: 0, y: 0, d: dist(pinch[0][8], pinch[1][8]) }
    else if (fist) now = { mode: 'fourth', x: fist[9].x, y: fist[9].y, d: 0 }
    else if (pinch.length) now = { mode: 'turn', x: pinch[0][8].x, y: pinch[0][8].y, d: 0 }
    const p = this.prev
    if (now && p && p.mode === now.mode) {
      const dx = p.x - now.x, dy = now.y - p.y       // the camera image is mirrored
      if (now.mode === 'zoom') this.sky.zoom(Math.min(1.15, Math.max(0.87, p.d / Math.max(now.d, 0.02))))
      else if (now.mode === 'turn') this.sky.nudge(dx * 0.9, dy * 0.9)
      else this.sky.nudge(0, 0, dx * 0.9)
    }
    this.prev = now
    this.onstate(now ? { zoom: '缩放', turn: '旋转', fourth: '转动第四维' }[now.mode]! : hands.length ? '捏合旋转，双手捏合缩放，握拳转第四维' : '把手放到镜头前')
  }
}

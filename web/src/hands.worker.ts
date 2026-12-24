/** The hand model, away from the page's own thread, so that looking for hands never delays a frame. */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'
import { Eyes } from './eyes'
import { SURE } from './gesture'

const page = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null }
const eyes = new Eyes()
let one: HandLandmarker | null = null, two: HandLandmarker | null = null
async function make(base: string, numHands: 1 | 2) {
  const files = await FilesetResolver.forVisionTasks(base, true)
  // The loader hands out its factory only the first time it is imported; another address makes it another module.
  if (numHands === 1) files.wasmLoaderPath += '?one'
  const m = await HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${base}/hand_landmarker.task`, delegate: 'GPU' }, runningMode: 'VIDEO', numHands, ...SURE, canvas: new OffscreenCanvas(1, 1),
  })
  // The first look compiles everything and can take seconds; do it now, on an empty picture, not on the user's first gesture.
  const blank = new OffscreenCanvas(640, 480); blank.getContext('2d')!.fillRect(0, 0, 640, 480)
  m.detectForVideo(blank as unknown as HTMLCanvasElement, 0)
  return m
}
page.onmessage = async (e: MessageEvent<{ base?: string; frame?: ImageBitmap; t?: number }>) => {
  const { base, frame, t } = e.data
  try {
    if (base) {
      two = await make(base, 2)
      // Without the quick one everything still works, only slower.
      one = await make(base, 1).catch(err => { console.warn('单手模型没有启动：', err); return null })
      page.postMessage({ ready: true })
    } else if (frame && two) {
      const r = (one && eyes.want(t!) === 1 ? one : two).detectForVideo(frame, t!)
      eyes.saw(t!, r.landmarks.length)
      frame.close()
      page.postMessage({ t, hands: r.landmarks, world: r.worldLandmarks })
    }
  } catch (err) { frame?.close(); page.postMessage({ error: String((err as Error).message ?? err) }) }
}

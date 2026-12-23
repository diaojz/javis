/** The hand model, away from the page's own thread, so that looking for hands never delays a frame. */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision'

const page = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null }
let model: HandLandmarker | null = null
page.onmessage = async (e: MessageEvent<{ base?: string; frame?: ImageBitmap; t?: number }>) => {
  const { base, frame, t } = e.data
  try {
    if (base) {
      model = await HandLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(base, true), {
        baseOptions: { modelAssetPath: `${base}/hand_landmarker.task`, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 2, canvas: new OffscreenCanvas(1, 1),
      })
      // The first look compiles everything and can take seconds; do it now, on an empty picture, not on the user's first gesture.
      const blank = new OffscreenCanvas(640, 480); blank.getContext('2d')!.fillRect(0, 0, 640, 480)
      model.detectForVideo(blank as unknown as HTMLCanvasElement, 0)
      page.postMessage({ ready: true })
    } else if (frame && model) {
      const r = model.detectForVideo(frame, t!)
      frame.close()
      page.postMessage({ t, hands: r.landmarks, world: r.worldLandmarks })
    }
  } catch (err) { frame?.close(); page.postMessage({ error: String((err as Error).message ?? err) }) }
}

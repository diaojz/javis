const NAMES = { audio: '麦克风', video: '摄像头' }

/** Why the camera or microphone did not open, and what to do about it. */
export function refusal(kind: keyof typeof NAMES, e: unknown): string {
  const n = NAMES[kind], why = (e as { name?: string } | null)?.name
  if (why === 'NotAllowedError' || why === 'SecurityError') return `没有${n}权限，请在浏览器地址栏左侧允许`
  if (why === 'NotFoundError' || why === 'OverconstrainedError') return `没有找到可用的${n}，接好后再试`
  if (why === 'NotReadableError' || why === 'AbortError') return `${n}打不开，可能正被别的程序占用`
  return `${n}打不开，请重试`
}

export async function open(kind: keyof typeof NAMES, want: MediaTrackConstraints): Promise<MediaStream> {
  if (!navigator.mediaDevices) throw new Error(`这个浏览器不能使用${NAMES[kind]}`)
  try { return await navigator.mediaDevices.getUserMedia({ [kind]: want }) } catch (e) { throw new Error(refusal(kind, e)) }
}

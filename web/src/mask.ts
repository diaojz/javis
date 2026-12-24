import { h, modal, toast } from './dom'
import { faceFrom, forget, keep, saved } from './face'
import type { Face, Look } from './face'
import type { Stage } from './stage'

/** Which face is behind the open face of 守汐: the dialog, and what this browser remembers of it. */
export class Mask {
  private pid = ''; private face: Face | null = null
  private look: Look = localStorage.getItem('face-look') === 'gold' ? 'gold' : 'holo'
  private up = localStorage.getItem('visor') === 'up'
  constructor(private sky: Stage) {}

  /** Another person, another face. */
  wear(pid: string) {
    if (pid === this.pid) return
    this.pid = pid; this.face = saved(pid); this.apply()
  }
  private apply() { this.sky.setFace(this.face, this.look); this.sky.setVisor(this.up) }
  private lift(up: boolean) { this.up = up; localStorage.setItem('visor', up ? 'up' : 'down'); this.sky.setVisor(up) }

  dialog(pid: string) {
    if (!pid) return
    this.wear(pid)
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true }), state = h('p', { class: 'hint', role: 'status' })
    const pick = h('button', { type: 'button', onclick: () => file.click() }, this.face ? '换一张照片' : '上传照片')
    const choice = <T extends string>(name: string, all: [T, string][], now: () => T, set: (v: T) => void) => {
      const box = h('div', { class: 'modes', role: 'group', 'aria-label': name }, all.map(([v, label]) => h('button', { type: 'button', 'data-v': v, onclick: () => { set(v); draw() } }, label)))
      const draw = () => box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === now())))
      draw(); return h('div', { class: 'pair' }, h('span', {}, name), box)
    }
    const drop = h('button', { type: 'button', class: 'danger', hidden: !this.face, onclick: () => { forget(pid); this.face = null; this.apply(); m.close(); toast('已删除这张脸') } }, '删除这张脸')
    const take = async (f?: File) => {
      if (!f || pick.disabled) return
      pick.disabled = true; state.textContent = '正在找脸，第一次要加载模型，稍等几秒'
      try {
        const face = await faceFrom(f)
        if (pid !== this.pid) return
        this.face = face; this.up = true; localStorage.setItem('visor', 'up'); this.apply(); m.close()
        keep(pid, face); toast('换好了')
      } catch (e) { toast((e as Error).message, true) } finally { pick.disabled = false; state.textContent = ''; file.value = '' }
    }
    file.addEventListener('change', () => void take(file.files?.[0]))
    const m = modal('换脸',
      h('p', {}, '上传一张正面照，脸会变成立体的，守汐的脸打开时就能看到。也可以把照片拖到这里。'),
      h('div', { class: 'row' }, pick, file, drop), state,
      choice<Look>('效果', [['holo', '全息'], ['gold', '鎏金']], () => this.look, v => { this.look = v; localStorage.setItem('face-look', v); this.apply() }),
      choice('守汐的脸', [['up', '打开'], ['down', '合上']], () => this.up ? 'up' : 'down', v => this.lift(v === 'up')),
      h('p', { class: 'hint' }, '照片只在这个页面里处理，不会上传。处理结果只存在这个浏览器，不进备份。请只用本人或已经同意的人的照片。'))
    // A photo dropped here is a face, not a memory to import.
    m.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); void take(e.dataTransfer?.files[0]) })
    m.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation() })
  }
}

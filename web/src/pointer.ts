import { h, toast } from './dom'
import type { Reading } from './gesture'
import { Glide } from './glide'
import { same } from './machine'
import type { Machine, Target } from './machine'
import type { Cue, Tune } from './sfx'
import type { Stage } from './stage'

const CONTROL = 'button,a[href],summary,input,textarea,select,label,audio,video'
/** Browsers only open these for a real click, and deleting should never happen by a stray pinch. */
const MOUSE_ONLY = 'button.danger,button.drop,a[target=_blank],select,input[type=file],input[type=range]'
/** What lies under the hand: a control of the page, something in the scene, or neither. */
interface Over { el: HTMLElement | null; ctl: HTMLElement | null; at: Target; scene: boolean }
const NOWHERE: Over = { el: null, ctl: null, at: null, scene: false }
interface Box { x: number; y: number; w: number; h: number }
const calm = matchMedia('(prefers-reduced-motion: reduce)')
export type Did = 'move' | 'tap' | 'drag'

/** The hand as a pointer for the whole page: buttons, lists and dialogs as well as the 3D scene.
 *  Readings arrive about 30 times a second; everything visible moves with the screen, in between them too. */
export class HandPointer {
  private dot = h('div', { class: 'hand-cursor' }, h('b'), h('i'))
  /** Four corners that close around whatever would be pressed, and glide from one thing to the next. */
  private lock = h('div', { class: 'hand-lock', hidden: true }, h('i'), h('i'), h('i'), h('i'))
  /** Light between two hands, or between the place taken hold of and the hand. */
  private beam = h('div', { class: 'hand-beam', hidden: true })
  readonly el = h('div', { class: 'hand-layer', popover: 'manual', hidden: true, 'aria-hidden': 'true' }, this.beam, this.lock, this.dot)
  private frameAt: Box | null = null
  private ends: [Glide, Glide] | null = null; private from: { x: number; y: number } | null = null
  /** A small sound for what the fingers cannot feel. */
  oncue: (k: Cue, tune?: Tune) => void = () => {}
  /** Something was done for the first time or again; the coach listens. */
  ondid: (d: Did) => void = () => {}
  private to = { x: 0, y: 0 }; private now = new Glide()
  /** How far the hand went since the pinch became a drag, in pixels. */
  private went = { x: 0, y: 0 }
  private over: Over = NOWHERE
  private down: Over = NOWHERE
  private kind: 'scene' | 'scroll' | null = null
  private box: HTMLElement | null = null; private pos = 0; private debt = 0; private speed = 0
  private raf = 0; private last = 0
  private quiet = 0

  constructor(private sky: Stage, private machine: Machine, private hand: { cancel(): void; firm(k: number): void; cost: number }) {
    document.body.append(this.el)
    // A dialog lies above everything else, so the cursor has to climb on top of it again.
    addEventListener('jarvis:modal', () => { if (!this.el.hidden) this.raise() })
    // Whoever takes the mouse or types does not mean what their hand does meanwhile.
    const busy = () => { this.quiet = performance.now() + 700 }
    addEventListener('pointermove', e => { if (e.isTrusted && e.pointerType === 'mouse' && Math.abs(e.movementX) + Math.abs(e.movementY) > 2) busy() })
    addEventListener('pointerdown', e => { if (e.isTrusted) busy() })
    addEventListener('keydown', e => { if (e.isTrusted) busy() })
  }

  take(r: Reading) {
    if (performance.now() < this.quiet) { this.hand.cancel(); this.drop(); if (!this.el.hidden) this.leave(); return }
    if (r.hands) this.sky.watch(this.hand.cost)
    for (const e of r.events) switch (e.t) {
      case 'point': this.aim(e.x * innerWidth, e.y * innerHeight); break
      case 'away': this.leave(); break
      case 'down': this.aim(e.x * innerWidth, e.y * innerHeight); this.down = this.over; this.speed = 0; if (this.down.ctl && !this.down.scene && !scroller(this.down.el)) this.hand.firm(2)
        // Nothing here to press by mistake: the scene follows almost at once.
        else if (this.down.scene && !this.down.ctl && !this.down.at) this.hand.firm(0.5)
        this.oncue('pinch', this.pan()); break
      case 'tap': this.press(this.down); this.ondid('tap'); break
      case 'grab': this.grab(e.two); break
      case 'drag':
        this.went.x += e.dx * innerWidth; this.went.y += e.dy * innerHeight
        if (this.kind === 'scene') this.machine.send({ t: 'turn', by: 'hand', dx: e.dx, dy: e.dy })
        else if (this.kind === 'scroll') this.debt -= e.dy * innerHeight
        break
      case 'zoom': if (this.kind === 'scene') this.machine.send({ t: 'zoom', by: 'hand', f: e.f }); break
      case 'release':
        if (this.kind === 'scene') this.machine.send({ t: 'release', by: 'hand', vx: e.vx, vy: e.vy })
        else if (this.kind === 'scroll') this.speed = -e.vy * innerHeight
        if (this.kind) this.ondid('drag')
        // There was nothing to drag, only a button and an unsteady hand.
        else if (this.down.ctl && Math.hypot(this.went.x, this.went.y) < 70) { this.press(this.down); this.ondid('tap') }
        this.kind = null; this.from = null
        break
      case 'drop': this.drop(); break
    }
    if (r.pair) this.span(r.pair, r.lost); else this.ends = null
    if (r.cursor) this.show(r)
  }
  private pan(): Tune { return { pan: this.to.x / innerWidth * 1.2 - 0.6 } }
  /** Both hands hold the scene: no cursor, but a line of light from one to the other. */
  private span(p: NonNullable<Reading['pair']>, lost: boolean) {
    const t = performance.now(), at = p.map(q => ({ x: q.x * innerWidth, y: q.y * innerHeight }))
    // Which hand is listed first may change; the ends must not swap places.
    if (this.ends && Math.hypot(at[0].x - this.ends[0].x, at[0].y - this.ends[0].y) > Math.hypot(at[1].x - this.ends[0].x, at[1].y - this.ends[0].y)) at.reverse()
    const fresh = !this.ends; this.ends ??= [new Glide(), new Glide()]
    this.ends.forEach((g, i) => fresh ? g.jump(at[i].x, at[i].y, t) : g.aim(at[i].x, at[i].y, t, !lost))
    if (this.el.hidden) { this.el.hidden = false; this.raise() }
    this.run()
  }

  private grab(two: boolean) {
    const o = two ? this.over : this.down
    this.box = null; this.debt = this.speed = 0; this.went = { x: 0, y: 0 }
    if (two) this.down = NOWHERE
    // A line of text that lies over the scene is no reason not to turn it.
    const through = o.scene || (!!o.el && !o.ctl && !o.el.closest('dialog,.drawer,.talk') && !scroller(o.el))
    if (!document.querySelector('dialog[open]') && (two || through)) { this.kind = 'scene'; this.from = two ? null : { ...this.to }; this.mark(null); this.oncue('grab', this.pan()); if (two) this.machine.send({ t: 'hover', at: null }); this.machine.send({ t: 'grab', by: 'hand' }); return }
    this.box = two ? null : scroller(o.el)
    this.kind = this.box ? 'scroll' : null
    if (this.box) this.pos = this.box.scrollTop
  }
  private drop() { if (this.kind === 'scene') this.machine.send({ t: 'drop', by: 'hand' }); this.kind = null; this.from = null; this.speed = 0 }

  private aim(x: number, y: number) {
    const was = this.over, o = this.over = this.look(x, y, was)
    if ((o.ctl || o.at) && (o.ctl !== was.ctl || !same(o.at, was.at))) this.oncue('lock', { pan: x / innerWidth * 1.2 - 0.6 })
    this.mark(o.ctl)
    if (o.scene && !o.ctl) this.sky.aim(x, y); else this.sky.aim(null)
    this.machine.send({ t: 'hover', at: o.at })
  }
  private leave() {
    this.mark(null); this.over = NOWHERE; this.sky.aim(null); this.machine.send({ t: 'hover', at: null })
    this.from = this.ends = this.frameAt = null; this.lock.hidden = this.beam.hidden = true
    this.el.hidden = true; if (this.el.matches(':popover-open')) this.el.hidePopover()
  }
  private marked: HTMLElement | null = null
  private mark(el: HTMLElement | null) { if (el === this.marked) return; this.marked?.classList.remove('hand-over'); el?.classList.add('hand-over'); this.marked = el }

  /** Exactly what is under the hand wins; else a control right beside it, a memory close by, a control close by. */
  private look(x: number, y: number, was: Over): Over {
    const el = document.elementFromPoint(x, y) as HTMLElement | null, ctl = control(el)
    if (ctl) return { el, ctl, at: null, scene: !!ctl.closest('#labels') }
    const scene = !document.querySelector('dialog[open]') && (!el || el.id === 'sky' || el === document.body || el === document.documentElement)
    // Once on a control it takes a clear movement to leave it, so that it does not flicker at the edge.
    if (was.ctl?.isConnected) {
      const p = nearest(was.ctl, x, y), top = Math.hypot(p.x - x, p.y - y) < 24 ? document.elementFromPoint(p.x, p.y) as HTMLElement | null : null
      if (top && control(top) === was.ctl) return { ...was, el: top }
    }
    const beside = around(x, y, 14)
    if (beside) return beside
    const at = scene ? this.sky.pick(x, y, 38, this.machine.state.hover) : null
    return (!at || at.kind === 'heart' ? around(x, y, 28) : null) ?? { el, ctl: null, at, scene }
  }

  private press({ ctl, el, at, scene }: Over) {
    for (const e of [this.dot, this.lock]) { e.classList.remove('hit'); void e.offsetWidth; e.classList.add('hit') }
    if (ctl) {
      if (!ctl.isConnected) return
      if (ctl.matches(MOUSE_ONLY)) toast('这一步请用鼠标操作')
      else if (ctl instanceof HTMLMediaElement) { if (ctl.paused) void ctl.play().catch(() => toast('请用鼠标点一次播放')); else ctl.pause() }
      else if (ctl.matches('textarea,input:not([type=checkbox],[type=radio],[type=button],[type=submit])')) ctl.focus()
      else ctl.click()
      return
    }
    if (scene) return this.machine.send({ t: 'select', by: 'hand', at })
    const d = el?.closest('dialog')
    if (!d) return
    const b = d.getBoundingClientRect(), { x, y } = this.to
    if (x < b.left || x > b.right || y < b.top || y > b.bottom) d.close()          // beside it, as with the mouse
  }

  private show(r: Reading) {
    this.to = { x: r.cursor!.x * innerWidth, y: r.cursor!.y * innerHeight }
    const t = performance.now()
    this.now.aim(this.to.x, this.to.y, t, r.mode !== 'pinch' && !r.lost)
    if (this.el.hidden) { this.now.jump(this.to.x, this.to.y, t); this.el.hidden = false; this.raise() }
    this.ondid('move')
    this.el.style.setProperty('--q', r.squeeze.toFixed(2))
    const c = this.dot.classList; c.toggle('on', !!(this.over.ctl || this.over.at)); c.toggle('held', r.mode !== 'point'); c.toggle('lost', r.lost)
    this.run()
  }
  /** The corners. Coming from nowhere they close in from outside; from one target to the next they travel. */
  private surround(dt: number) {
    const { ctl, at } = this.over, spot = !this.kind && !this.ends && at ? this.sky.spot(at) : null, r = !this.kind && !this.ends && ctl?.isConnected ? ctl.getBoundingClientRect() : null
    const to: Box | null = r ? { x: r.x - 5, y: r.y - 5, w: r.width + 10, h: r.height + 10 } : spot ? { x: spot.x - 24, y: spot.y - 24, w: 48, h: 48 } : null
    this.lock.hidden = !to
    if (!to) { this.frameAt = null; return }
    const b = this.frameAt ??= calm.matches ? { ...to } : { x: to.x - 16, y: to.y - 16, w: to.w + 32, h: to.h + 32 }, k = calm.matches ? 1 : 1 - Math.exp(-dt * 24)
    b.x += (to.x - b.x) * k; b.y += (to.y - b.y) * k; b.w += (to.w - b.w) * k; b.h += (to.h - b.h) * k
    const s = this.lock.style; s.transform = `translate(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px)`; s.width = b.w.toFixed(1) + 'px'; s.height = b.h.toFixed(1) + 'px'
  }
  private connect(dt: number) {
    const t = performance.now(); this.ends?.forEach(g => g.step(t, dt))
    const [a, b] = this.ends ?? (this.from ? [this.from, this.now] : []), n = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0
    this.beam.hidden = n < 24; this.beam.classList.toggle('two', !!this.ends)
    if (n >= 24) { this.beam.style.width = n.toFixed(1) + 'px'; this.beam.style.transform = `translate(${a!.x.toFixed(1)}px,${a!.y.toFixed(1)}px) rotate(${Math.atan2(b!.y - a!.y, b!.x - a!.x).toFixed(4)}rad)` }
  }
  private raise() { if (!this.el.showPopover) return; if (this.el.matches(':popover-open')) this.el.hidePopover(); this.el.showPopover() }

  private run() { if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.frame) } }
  private frame = (t: number) => {
    const dt = Math.min(0.05, Math.max(0, (t - this.last) / 1000)); this.last = t
    // A memory pulls the cursor onto itself, and takes it along while the tree moves. A control nearby pulls it just inside.
    const c = this.over.ctl, near = !this.kind && c?.isConnected ? nearest(c, this.to.x, this.to.y) : null
    this.now.step(performance.now(), dt, !this.kind && this.over.at ? this.sky.spot(this.over.at) : near && (near.x !== this.to.x || near.y !== this.to.y) ? near : null)
    this.dot.hidden = !!this.ends
    this.dot.style.transform = `translate(${this.now.x.toFixed(1)}px,${this.now.y.toFixed(1)}px)`
    this.surround(dt); this.connect(dt)
    if (this.box) {
      const step = this.debt * (1 - Math.exp(-dt * 26)), max = this.box.scrollHeight - this.box.clientHeight
      this.debt -= step; this.pos = Math.min(max, Math.max(0, this.pos + step + this.speed * dt)); this.speed *= Math.exp(-dt * 3.2)
      this.box.scrollTop = this.pos
      if (this.kind !== 'scroll' && Math.abs(this.speed) < 15 && Math.abs(this.debt) < 0.5) this.box = null
    }
    this.raf = this.el.hidden && !this.box ? 0 : requestAnimationFrame(this.frame)
  }
}

/** The point of a control closest to here, a little inside its edge. */
function nearest(el: HTMLElement, x: number, y: number) {
  const b = el.getBoundingClientRect(), mx = Math.min(8, b.width / 2), my = Math.min(8, b.height / 2)
  return { x: Math.min(b.right - mx, Math.max(b.left + mx, x)), y: Math.min(b.bottom - my, Math.max(b.top + my, y)) }
}
/** A control on a ring of `r` pixels around a point. */
function around(x: number, y: number, r: number): Over | null {
  for (let k = 0; k < 8; k++) {
    const el = document.elementFromPoint(x + Math.cos(k * Math.PI / 4) * r, y + Math.sin(k * Math.PI / 4) * r) as HTMLElement | null, ctl = control(el)
    if (ctl) return { el, ctl, at: null, scene: !!ctl.closest('#labels') }
  }
  return null
}
function control(el: Element | null): HTMLElement | null {
  const c = el?.closest<HTMLElement>(CONTROL)
  return c && !c.matches(':disabled') ? c : null
}
const scrolls = (e: Element) => e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(e).overflowY)
/** The list to scroll when dragging here. In a dialog anywhere will do. */
function scroller(el: HTMLElement | null): HTMLElement | null {
  for (let e: HTMLElement | null = el; e && e !== document.body; e = e.parentElement) if (scrolls(e)) return e
  return [...(el?.closest('dialog,.drawer,.talk')?.querySelectorAll<HTMLElement>('*') ?? [])].find(scrolls) ?? null
}

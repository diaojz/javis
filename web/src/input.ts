import type { Machine, Source } from './machine'
import type { Stage } from './stage'

/** Mouse, touch and keyboard, translated into the same actions the hands use. */
export function bindInput(canvas: HTMLCanvasElement, stage: Stage, machine: Machine, help: () => void, find: () => void) {
  const ps = new Map<number, { x: number; y: number }>(), W = () => innerWidth, H = () => innerHeight
  let moved = 0, by: Source = 'mouse', most = 0, hover = 0, trail: { t: number; x: number; y: number }[] = []
  const centre = () => { const v = [...ps.values()]; return { x: v.reduce((n, p) => n + p.x, 0) / v.length, y: v.reduce((n, p) => n + p.y, 0) / v.length } }
  const gap = () => { const [a, b] = [...ps.values()]; return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }

  canvas.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    if (!ps.size) { moved = 0; most = 0; trail = []; by = e.pointerType === 'mouse' ? 'mouse' : 'touch' }
    ps.set(e.pointerId, { x: e.clientX, y: e.clientY }); most = Math.max(most, ps.size)
    // Touching a coasting scene stops it, like putting a hand on a spinning wheel.
    machine.send({ t: 'grab', by })
  })
  canvas.addEventListener('pointermove', e => {
    stage.peek(e.clientX / W() * 2 - 1, e.clientY / H() * 2 - 1); if (e.pointerType === 'mouse') stage.aim(e.clientX, e.clientY)
    const p = ps.get(e.pointerId)
    if (!p) {
      if (e.pointerType === 'mouse' && performance.now() - hover > 40) { hover = performance.now(); machine.send({ t: 'hover', at: stage.pick(e.clientX, e.clientY, 18, machine.state.hover) }) }
      return
    }
    const was = centre(), wide = ps.size === 2 ? gap() : 0
    p.x = e.clientX; p.y = e.clientY
    const now = centre(), dx = now.x - was.x, dy = now.y - was.y
    moved += Math.hypot(dx, dy) + (wide ? Math.abs(gap() - wide) : 0)
    if (moved < 6) return
    if (ps.size === 2) { machine.send({ t: 'zoom', by, f: wide / gap() }); machine.send({ t: 'fourth', by, d: dx / W() }) }
    else if (e.shiftKey) machine.send({ t: 'fourth', by, d: dx / W() })
    else if (most === 1) { trail.push({ t: e.timeStamp, x: e.clientX, y: e.clientY }); machine.send({ t: 'turn', by, dx: dx / W(), dy: dy / H() }) }
  })
  const up = (e: PointerEvent) => {
    if (!ps.delete(e.pointerId) || ps.size) return
    if (e.type === 'pointercancel') return machine.send({ t: 'drop', by })
    const recent = trail.filter(p => e.timeStamp - p.t < 90), a = recent[0], b = recent[recent.length - 1], s = a ? Math.max(0.03, (e.timeStamp - a.t) / 1000) : 1
    machine.send({ t: 'release', by, vx: a ? (b.x - a.x) / W() / s : 0, vy: a ? (b.y - a.y) / H() / s : 0 })
    if (moved < 6 && most === 1) machine.send({ t: 'select', at: stage.pick(e.clientX, e.clientY, by === 'touch' ? 26 : 15) })
  }
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', up)
  canvas.addEventListener('pointerleave', () => { if (!ps.size) { machine.send({ t: 'hover', at: null }); stage.peek(0, 0); stage.aim(null) } })
  canvas.addEventListener('contextmenu', e => e.preventDefault())
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
    machine.send({ t: 'zoom', by: 'mouse', f: Math.exp(Math.max(-120, Math.min(120, px)) * (e.ctrlKey ? 0.008 : 0.0014)) })
  }, { passive: false })

  addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === 'KeyK' && !e.isComposing && !document.querySelector('dialog[open]')) { e.preventDefault(); find(); return }
    if (e.isComposing || e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey) return
    if (document.querySelector('dialog[open]')) return            // the dialog closes itself on Escape
    const el = e.target as HTMLElement, typing = el.matches?.('input,textarea,select,[contenteditable]')
    if (e.key === 'Escape') { e.preventDefault(); if (typing && !machine.state.panel) el.blur(); else machine.send({ t: 'back' }); return }
    if (typing) return
    const onButton = el.matches?.('button,a,video,audio,summary')
    const turn = (dx: number, dy: number) => { machine.send({ t: 'grab', by: 'key' }); machine.send(e.shiftKey ? { t: 'fourth', by: 'key', d: dx } : { t: 'turn', by: 'key', dx, dy }); machine.send({ t: 'release', by: 'key', vx: e.shiftKey ? 0 : dx * 3, vy: e.shiftKey ? 0 : dy * 3 }) }
    switch (e.code) {
      case 'ArrowLeft': turn(-0.03, 0); break
      case 'ArrowRight': turn(0.03, 0); break
      case 'ArrowUp': turn(0, -0.04); break
      case 'ArrowDown': turn(0, 0.04); break
      case 'Equal': case 'NumpadAdd': machine.send({ t: 'zoom', by: 'key', f: 0.88 }); break
      case 'Minus': case 'NumpadSubtract': machine.send({ t: 'zoom', by: 'key', f: 1.14 }); break
      case 'KeyE': machine.send({ t: 'toggle' }); break
      case 'Comma': case 'Period': machine.send({ t: 'cycle', by: e.code === 'Period' ? 1 : -1 }); break
      case 'KeyP': machine.send({ t: 'depart', by: 'key' }); break
      case 'KeyH': machine.send({ t: 'overview' }); break
      case 'BracketLeft': case 'BracketRight': {
        const h = machine.state.hover, id = stage.neighbour(h?.kind === 'memory' ? h.id : null, e.code === 'BracketRight' ? 1 : -1)
        if (id !== null) machine.send({ t: 'hover', at: { kind: 'memory', id } })
        break
      }
      case 'Enter': case 'Space': if (onButton) return; machine.send({ t: 'select', by: 'key', at: machine.state.hover ?? (machine.state.pick !== null ? { kind: 'memory', id: machine.state.pick } : null) ?? { kind: 'heart' } }); break
      case 'Slash': if (e.shiftKey) help(); else find(); break
      default: return
    }
    e.preventDefault()
  })
}

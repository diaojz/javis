import { h, modal } from './dom'

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Write text out from the top, about 90 characters a second and never longer than 3 seconds. Returns "finish now". */
export function typeOut(el: HTMLElement, text: string, done: () => void = () => {}) {
  const all = [...text], node = document.createTextNode(''), rate = Math.max(90, all.length / 3)
  let n = 0, t0 = 0, over = false
  el.append(node)
  const finish = () => { if (over) return; over = true; node.data = text; el.classList.remove('typing'); done() }
  if (still()) { finish(); return finish }
  el.classList.add('typing')
  const tick = (t: number) => {
    if (over) return
    if (!el.isConnected) { over = true; return }
    t0 ||= t
    const to = Math.min(all.length, Math.floor((t - t0) / 1000 * rate))
    if (to > n) { node.appendData(all.slice(n, to).join('')); n = to }
    if (n < all.length) requestAnimationFrame(tick); else finish()
  }
  requestAnimationFrame(tick)
  return finish
}

/** A memory shown like an object under analysis: the frame opens, facts arrive line by line, then the text streams in, top to bottom. */
export function holoCard(o: { code: string; title: string; facts: [string, string][]; media: HTMLElement | null; text: string; hint: string }) {
  const body = h('div', { class: 'scan' }), text = h('p', { class: 'fulltext' }), d = modal(o.title, body, h('p', { class: 'keys' }, o.hint))
  d.classList.add('holo')
  d.querySelector('header')!.prepend(h('i', { class: 'reticle', 'aria-hidden': 'true' }))
  d.querySelector('h2')!.prepend(h('small', {}, o.code))
  const facts = o.facts.filter(f => f[1]), step = still() ? 0 : 90, at = (i: number) => `animation-delay:${260 + i * step}ms`
  if (facts.length) body.append(h('dl', {}, facts.map(([k, v], i) => h('div', { style: at(i) }, h('dt', {}, k), h('dd', {}, v)))))
  if (o.media) body.append(h('div', { class: 'specimen', style: at(facts.length) }, o.media))
  body.append(text)
  let finish = () => {}
  setTimeout(() => { if (d.isConnected) finish = typeOut(text, o.text) }, still() ? 0 : 300 + (facts.length + (o.media ? 3 : 0)) * step)
  text.addEventListener('click', () => finish())
  return d
}

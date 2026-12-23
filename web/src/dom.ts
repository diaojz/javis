type Child = Node | string | number | null | undefined | false
type Props = Record<string, unknown>

/** Build an element. Text always becomes a text node, so imported memories can never inject markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener)
    else if (k === 'style') el.style.cssText = String(v)
    else if (k === 'value') (el as unknown as HTMLInputElement).value = String(v)
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c))
  return el
}

export function toast(text: string, bad = false) {
  const t = h('div', { class: bad ? 'toast bad' : 'toast' }, text)
  document.getElementById('toasts')!.append(t)
  setTimeout(() => t.remove(), bad ? 7000 : 3200)
}

/** Run an async action from a button: disabled while running, errors become toasts. */
export function act(fn: (b: HTMLButtonElement) => Promise<unknown>) {
  return async (e: Event) => {
    const b = e.currentTarget as HTMLButtonElement
    if (b.disabled) return
    b.disabled = true
    try { await fn(b) } catch (x) { toast((x as Error).message, true) } finally { b.disabled = false }
  }
}

export function modal(title: string, ...body: Child[]): HTMLDialogElement {
  const d = h('dialog', { 'aria-label': title },
    h('header', {}, h('h2', {}, title), h('button', { class: 'ghost', type: 'button', onclick: () => d.close() }, '关闭')), body) as HTMLDialogElement
  d.addEventListener('close', () => { d.remove(); dispatchEvent(new CustomEvent('jarvis:modal', { detail: !!document.querySelector('dialog[open]') })) })
  d.addEventListener('click', e => { if (e.target === d) d.close() })
  document.body.append(d)
  d.showModal()
  dispatchEvent(new CustomEvent('jarvis:modal', { detail: true }))
  return d
}

export const num = (n: number) => n.toLocaleString('zh-CN')
export const day = (t: number | null) => t ? new Date(t * 1000).toLocaleDateString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric' }) : '时间未知'
export const clock = (t: number | null) => t ? new Date(t * 1000).toLocaleString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '时间未知'
export const size = (b: number) => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.ceil(b / 1e3) + ' KB'

/** Data readout in the top-right corner. Everything visible in the scene itself is rendered in 3D by Stage. */
export class Hud {
  private data = document.createElement('dl')
  private vals = new Map<string, HTMLElement>()

  constructor(root: HTMLElement) {
    root.append(this.data)
    const tick = () => this.set({ 时间: new Date().toLocaleTimeString('zh-CN', { hour12: false }) })
    tick(); setInterval(tick, 1000)
  }

  set(v: Record<string, string>) {
    for (const [k, x] of Object.entries(v)) {
      let dd = this.vals.get(k)
      if (!dd) {
        const dt = document.createElement('dt')
        dd = document.createElement('dd'); dt.textContent = k
        const row = document.createElement('div'); row.append(dt, dd); this.data.append(row); this.vals.set(k, dd)
      }
      if (dd.textContent !== x) dd.textContent = x
    }
  }
  clear() { for (const [k, d] of this.vals) if (k !== '时间') { d.parentElement!.remove(); this.vals.delete(k) } }
}

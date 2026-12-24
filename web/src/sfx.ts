/** Every sound is made here from oscillators and noise: nothing is sampled, nothing is downloaded.
 *  守汐 is glass, porcelain and breath. The tree is breath, wood and bells, always in one pentatonic scale. */
export type Cue = 'assemble' | 'power' | 'visor-up' | 'visor-down' | 'blip' | 'scan'
  | 'lock' | 'pinch' | 'grab'
  | 'fall' | 'grow' | 'bloom' | 'open' | 'close' | 'bell' | 'recall'
/** `pan`: -1 left .. 1 right. `n`: which one, so that the same memory always rings the same note. */
export interface Tune { pan?: number; n?: number }

const SCALE = [0, 2, 4, 7, 9], ROOT = 293.66                       // D major pentatonic
/** The k-th step of the scale; five steps make an octave. */
export const pitch = (k: number) => ROOT * 2 ** (Math.floor(k / 5) + SCALE[((k % 5) + 5) % 5] / 12)
/** The least time between two cues of a kind, in seconds, so that sweeping over memories does not become a rattle. */
const REST: Partial<Record<Cue, number>> = { lock: 0.07, pinch: 0.05, grab: 0.2, bell: 0.09, blip: 0.07, recall: 0.8, scan: 0.8, bloom: 0.8, fall: 3, grow: 3, assemble: 0.4, open: 0.25, close: 0.25, 'visor-up': 0.25, 'visor-down': 0.25 }

interface Tone { type?: OscillatorType; to?: number; attack?: number; pan?: number; wet?: number; low?: number; hold?: number }

/** Schedules cues on any context, also on an offline one, which is how they are measured. */
export class Synth {
  readonly out: GainNode
  private dry: GainNode; private hall: ConvolverNode; private hiss: AudioBuffer
  constructor(private c: BaseAudioContext) {
    this.out = c.createGain(); this.dry = c.createGain(); this.hall = c.createConvolver(); this.hall.buffer = room(c)
    const press = c.createDynamicsCompressor()
    press.threshold.value = -14; press.ratio.value = 5; press.attack.value = 0.004; press.release.value = 0.2
    this.dry.connect(press); this.hall.connect(press); press.connect(this.out).connect(c.destination)
    this.hiss = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)
    const d = this.hiss.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  }

  cue(k: Cue, { pan = 0, n = 0 }: Tune = {}, t = this.c.currentTime + 0.005) {
    switch (k) {
      // The hand feels nothing, so the ear gets it: closing in, touching, taking hold. Barely there on purpose.
      case 'lock': this.tone(t, 0.05, 0.022, 1760, { attack: 0.002, pan, wet: 0.15 }); break
      case 'pinch': this.tone(t, 0.09, 0.05, 880, { to: 1320, attack: 0.002, pan, wet: 0.2 }); break
      case 'grab': this.tone(t, 0.3, 0.06, 147, { to: 220, attack: 0.02, pan, wet: 0.35 }); this.air(t, 0.25, 0.025, 700, 2200, 0.9, { attack: 0.08, pan, wet: 0.3 }); break
      case 'assemble':
        // Many thin leaves touching on their way up.
        this.air(t, 1.9, 0.08, 500, 3600, 0.9, { attack: 1.1, wet: 0.45 }); this.tone(t, 2.0, 0.14, 55, { to: 110, attack: 1.0, wet: 0.3 })
        for (let i = 0; i < 14; i++) this.tone(t + 0.15 + i * 0.115, 0.5, 0.035 + i * 0.001, [440, 660, 880, 990, 1320][i % 5] * (i > 8 ? 2 : 1), { pan: i % 2 ? 0.35 : -0.35, wet: 0.55 })
        break
      case 'power':
        // It wakes: an open fifth, softly.
        for (const [f, g] of [[110, 0.13], [165, 0.10], [330, 0.05], [660, 0.025], [990, 0.012]]) this.tone(t, 2.2, g, f, { attack: 0.4, wet: 0.5 })
        this.air(t, 0.9, 0.03, 1800, 6000, 2, { attack: 0.5, wet: 0.45 })
        break
      case 'visor-up':
        this.air(t, 0.7, 0.06, 1400, 5200, 0.9, { attack: 0.25, wet: 0.35 })
        for (let i = 0; i < 5; i++) this.tone(t + i * 0.06, 0.6, 0.05, [660, 880, 990, 1320, 1760][i], { pan: (i - 2) * 0.15, wet: 0.5 })
        break
      case 'visor-down':
        this.air(t, 0.6, 0.05, 4200, 1100, 0.9, { attack: 0.1, wet: 0.3 })
        for (let i = 0; i < 5; i++) this.tone(t + i * 0.06, 0.5, 0.045, [1760, 1320, 990, 880, 660][i], { pan: (2 - i) * 0.15, wet: 0.5 })
        break
      case 'blip': this.tone(t, 0.07, 0.17, 1180, { type: 'triangle', to: 1560, pan }); this.tone(t + 0.06, 0.12, 0.13, 1760, { pan, wet: 0.35 }); break
      case 'scan':
        this.tone(t, 1.7, 0.09, 90, { type: 'sawtooth', to: 260, attack: 0.9, low: 900, wet: 0.2 }); this.air(t, 1.7, 0.035, 900, 5200, 3, { attack: 1.1, wet: 0.3 })
        for (let i = 0; i < 9; i++) this.tone(t + i * 0.17 - i * i * 0.004, 0.06, 0.06, [880, 1320, 1174, 1760][i % 4], { type: 'triangle', pan: i % 2 ? 0.4 : -0.4, wet: 0.25 })
        break
      case 'fall':
        // Down through the air: silence first, then wind that rises and lets go at the shore.
        this.pad(t, 6.5, 0.05); this.tone(t, 6, 0.10, 55, { to: 82, attack: 3, wet: 0.4 }); this.air(t + 1.2, 5, 0.13, 180, 1100, 0.6, { attack: 3.4, wet: 0.5 })
        ;[-5, 0, 4].forEach((s, i) => this.bell(t + 0.1 + i * 0.5, s, 0.045, (i - 1) * 0.5, 2.4))
        break
      case 'grow':
        this.breath(t, 4.4, 0.13); this.pad(t, 4.6, 0.075)
        // From the roots up: slow and low first, then more and higher, like buds opening.
        ;[-5, -3, 0, 1, 2, 4, 5, 7, 8, 9, 10, 12].forEach((s, i, a) => this.bell(t + 0.35 + 3.3 * (i / a.length) ** 0.75, s, 0.05 + 0.03 * (i / a.length), Math.sin(i * 2.4) * 0.65, 1.9))
        this.wood(t + 0.2, 92, 0.14); this.wood(t + 1.1, 116, 0.09)
        break
      case 'bloom':
        this.breath(t, 2.2, 0.11); this.pad(t, 2.6, 0.06); this.wood(t, 104, 0.12)
        ;[0, 2, 4, 5, 7, 9, 10].forEach((s, i) => this.bell(t + 0.12 + i * 0.13, s, 0.07, Math.sin(i * 2.4) * 0.6, 1.7))
        break
      case 'open': this.breath(t, 1.1, 0.12); this.wood(t, 120, 0.13); [0, 2, 4, 7].forEach((s, i) => this.bell(t + 0.04 + i * 0.075, s, 0.08, (i - 1.5) * 0.35, 1.3)); break
      case 'close': this.breath(t, 0.8, 0.09); [5, 2, 0].forEach((s, i) => this.bell(t + i * 0.085, s, 0.075, (1 - i) * 0.3, 1.2)); this.wood(t + 0.26, 98, 0.13); break
      case 'bell': this.wood(t, 260 + (n % 5) * 14, 0.05, pan); this.bell(t, 3 + (n * 7) % 9, 0.11, pan, 1.3); break
      case 'recall':
        // Light travels up the trunk for a second and a half before it reaches the memories.
        this.breath(t, 2.2, 0.07)
        ;[-5, -3, -1, 0, 2, 4, 5, 7].forEach((s, i) => this.bell(t + i * 0.19, s, 0.04 + i * 0.004, Math.sin(i * 1.9) * 0.5, 1.2))
        break
    }
  }

  // ---------------------------------------------------------------- building blocks
  private to(node: AudioNode, pan = 0, wet = 0) {
    const p = this.c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan))
    node.connect(p).connect(this.dry)
    if (wet) { const g = this.c.createGain(); g.gain.value = wet; p.connect(g).connect(this.hall) }
  }
  private swell(t: number, d: number, gain: number, attack: number) {
    const g = this.c.createGain(), a = Math.min(attack, d * 0.9)
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + d)
    return g
  }
  private tone(t: number, d: number, gain: number, f: number, { type = 'sine', to = f, attack = 0.004, pan = 0, wet = 0, low = 0 }: Tone = {}) {
    const o = this.c.createOscillator(), g = this.swell(t, d, gain, attack)
    o.type = type; o.frequency.setValueAtTime(f, t); if (to !== f) o.frequency.exponentialRampToValueAtTime(to, t + d * 0.8)
    if (low) { const q = this.c.createBiquadFilter(); q.frequency.value = low; o.connect(q).connect(g) } else o.connect(g)
    this.to(g, pan, wet); o.start(t); o.stop(t + d + 0.02)
  }
  private air(t: number, d: number, gain: number, f: number, to: number, q: number, { attack = 0.05, pan = 0, wet = 0 }: Tone = {}) {
    const s = this.c.createBufferSource(), b = this.c.createBiquadFilter(), g = this.swell(t, d, gain, attack)
    s.buffer = this.hiss; s.loop = true
    b.type = 'bandpass'; b.Q.value = q; b.frequency.setValueAtTime(f, t); b.frequency.exponentialRampToValueAtTime(to, t + d)
    s.connect(b).connect(g); this.to(g, pan, wet); s.start(t, Math.random()); s.stop(t + d + 0.02)
  }
  private bell(t: number, step: number, gain: number, pan = 0, d = 1.5) {
    const f = pitch(step)
    this.tone(t, d, gain, f, { attack: 0.006, pan, wet: 0.7 }); this.tone(t, d * 0.55, gain * 0.32, f * 2.004, { attack: 0.004, pan, wet: 0.6 }); this.tone(t, d * 0.2, gain * 0.16, f * 5.4, { attack: 0.002, pan, wet: 0.4 })
  }
  private wood(t: number, f: number, gain: number, pan = 0) { this.tone(t, 0.2, gain, f, { to: f * 0.82, attack: 0.002, pan, wet: 0.3 }); this.tone(t, 0.07, gain * 0.5, f * 2.7, { attack: 0.001, pan, wet: 0.2 }) }
  private breath(t: number, d: number, gain: number) { this.air(t, d, gain, 240, 900, 0.7, { attack: d * 0.45, pan: -0.25, wet: 0.5 }); this.air(t, d, gain * 0.6, 500, 1700, 0.9, { attack: d * 0.55, pan: 0.3, wet: 0.5 }) }
  private pad(t: number, d: number, gain: number) { for (const [s, x] of [[-10, -0.3], [-7, 0.3], [-5, 0], [-2, 0.2]]) for (const off of [0.997, 1.003]) this.tone(t, d, gain, pitch(s) * off, { attack: d * 0.45, pan: x, wet: 0.5 }) }
}

/** The sound of a large, soft room. */
function room(c: BaseAudioContext) {
  const n = Math.floor(c.sampleRate * 2.2), b = c.createBuffer(2, n, c.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch)
    let soft = 0
    for (let i = 0; i < n; i++) { soft += ((Math.random() * 2 - 1) - soft) * 0.45; d[i] = soft * (1 - i / n) ** 3.2 }
  }
  return b
}

/** What the page talks to: one switch, quiet while somebody speaks, silent while the microphone is open. */
export class Sfx {
  on = localStorage.getItem('sfx') !== '0'
  /** True while nothing may sound. */
  muted: () => boolean = () => false
  private synth: Synth | null = null
  private at: AudioContext | null = null
  private last = new Map<Cue, number>()
  private missed: Cue | null = null
  private ctx: () => AudioContext
  constructor(ctx: () => AudioContext) {
    this.ctx = ctx
    // Browsers stay silent until the first click or key. An entrance missed because of that is made up for then.
    const wake = () => {
      removeEventListener('pointerdown', wake, true); removeEventListener('keydown', wake, true)
      const k = this.missed; this.missed = null
      if (this.on) void this.ctx().resume().then(() => { if (k) this.play(k) })
    }
    addEventListener('pointerdown', wake, true); addEventListener('keydown', wake, true)
  }
  set(on: boolean) { this.on = on; localStorage.setItem('sfx', on ? '1' : '0'); if (this.synth) this.synth.out.gain.value = on ? LOUD : 0 }
  play(k: Cue, tune?: Tune) {
    if (!this.on || this.muted()) return
    if (!navigator.userActivation?.hasBeenActive) { if (k === 'power') this.missed = 'power'; else if (k === 'grow' || k === 'bloom') this.missed = 'bloom'; return }
    const c = this.ctx(), now = c.currentTime
    if (c.state !== 'running') { void c.resume(); if (k !== 'power' && k !== 'bloom') return }
    if (now - (this.last.get(k) ?? -9) < (REST[k] ?? 0)) return
    this.last.set(k, now)
    if (!this.synth || this.at !== c) { this.synth = new Synth(c); this.at = c; this.synth.out.gain.value = LOUD }     // a dead context was replaced
    this.synth.cue(k, tune)
  }
  /** Step back while JARVIS is speaking. */
  duck(speaking: boolean) { if (this.synth && this.on) this.synth.out.gain.setTargetAtTime(speaking ? LOUD * 0.3 : LOUD, this.ctx().currentTime, 0.12) }
}
const LOUD = 1

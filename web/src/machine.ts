/** One state machine for the whole page. Mouse, touch, keyboard and hands all speak in the same actions,
 *  so "back" or "select" can never mean two different things depending on where it came from.
 *  Pure: step() returns the next state and the effects to run. No DOM, no Three.js. */
export type Source = 'mouse' | 'touch' | 'key' | 'hand' | 'ui'
export type Target =
  | { kind: 'memory'; id: number }
  | { kind: 'cluster'; c: number }
  | { kind: 'part'; key: string }
  | { kind: 'heart' }
  | null

export interface State {
  /** Not at the tree: in orbit, on the way down, or at the shore. */
  away: boolean
  /** The heart has opened into its functions, or is on its way there. */
  open: boolean
  panel: string
  modal: boolean
  /** Some memories are lit and the rest dimmed. */
  lit: boolean
  /** The view is no longer where it started. */
  moved: boolean
  hover: Target
  /** The memory that was chosen with the mouse but not opened yet. */
  pick: number | null
  /** Whoever is dragging right now. Nobody else can move the scene meanwhile. */
  owner: Source | null
}
export const START: State = { away: true, open: false, panel: '', modal: false, lit: false, moved: false, hover: null, pick: null, owner: null }

export type Action =
  | { t: 'ready' }                                        // we have arrived at the tree
  | { t: 'depart'; by?: Source }                          // back to the planet: pulled away from the tree, or ('ui', 'key') asked for
  | { t: 'hover'; at: Target }
  | { t: 'select'; at: Target; by?: Source }
  | { t: 'toggle' }                                       // open or close the heart
  | { t: 'back' }
  | { t: 'grab'; by: Source }
  | { t: 'turn'; by: Source; dx: number; dy: number }
  | { t: 'fourth'; by: Source; d: number }
  | { t: 'zoom'; by: Source; f: number }
  | { t: 'release'; by: Source; vx?: number; vy?: number }
  | { t: 'drop'; by: Source }                             // tracking lost: let go without throwing
  | { t: 'panel'; key: string }                           // the page opened ('' = closed) a panel
  | { t: 'modal'; on: boolean }
  | { t: 'lit'; on: boolean }
  | { t: 'cycle'; by: 1 | -1 }                            // walk to the next or previous topic
  | { t: 'overview' }                                     // put everything back at once
  | { t: 'reset' }                                        // another persona was loaded

export type Effect =
  | { do: 'skip' }
  | { do: 'onward' }
  | { do: 'depart'; all: boolean }
  | { do: 'explode'; to: 0 | 1 }
  | { do: 'show'; key: string }
  | { do: 'hide' }
  | { do: 'close' }
  | { do: 'pick'; id: number }
  | { do: 'memory'; id: number }
  | { do: 'island'; c: number }
  | { do: 'cycle'; by: 1 | -1 }
  | { do: 'dark' }
  | { do: 'home' }
  | { do: 'hold' }
  | { do: 'turn'; dx: number; dy: number }
  | { do: 'fourth'; d: number }
  | { do: 'zoom'; f: number }
  | { do: 'throw'; vx: number; vy: number }
  | { do: 'cancel'; who: Source }
  | { do: 'hover'; at: Target }

export const same = (a: Target, b: Target) => a === b || (!!a && !!b && a.kind === b.kind
  && (a as { id?: number }).id === (b as { id?: number }).id && (a as { c?: number }).c === (b as { c?: number }).c && (a as { key?: string }).key === (b as { key?: string }).key)

/** What "back" would do now. Also drives the hint next to the back button. */
export function layer(s: State): 'away' | 'modal' | 'panel' | 'pick' | 'open' | 'lit' | 'moved' | null {
  return s.modal ? 'modal' : s.panel ? 'panel' : s.away ? 'away' : s.pick !== null ? 'pick' : s.open ? 'open' : s.lit ? 'lit' : s.moved ? 'moved' : null
}

export function step(s: State, a: Action): [State, Effect[]] {
  const none: [State, Effect[]] = [s, []]
  switch (a.t) {
    case 'ready': return s.away ? [{ ...s, away: false }, []] : none
    case 'reset': return [{ ...START, away: s.away }, [{ do: 'explode', to: 0 }, { do: 'home' }, { do: 'hover', at: null }]]
    case 'panel': return s.panel === a.key ? none : [{ ...s, panel: a.key, lit: a.key ? s.lit : false }, s.away && a.key ? [{ do: 'skip' }] : []]
    case 'modal': return s.modal === a.on ? none : [{ ...s, modal: a.on, hover: null, pick: a.on ? s.pick : null }, [{ do: 'hover', at: null }]]
    case 'lit': return s.lit === a.on ? none : [{ ...s, lit: a.on }, []]
    case 'back': switch (layer(s)) {
      case 'away': return [s, [{ do: 'skip' }]]
      case 'modal': return [{ ...s, modal: false, pick: null }, [{ do: 'close' }, { do: 'hover', at: null }]]
      case 'panel': return [{ ...s, panel: '', lit: false }, [{ do: 'hide' }, { do: 'dark' }]]
      case 'pick': return [{ ...s, pick: null, hover: null }, [{ do: 'hover', at: null }]]
      case 'open': return [{ ...s, open: false, owner: null, hover: null }, [{ do: 'explode', to: 0 }, { do: 'hover', at: null }]]
      case 'lit': return [{ ...s, lit: false }, [{ do: 'dark' }]]
      case 'moved': return [{ ...s, moved: false }, [{ do: 'home' }]]
      default: return none
    }
  }
  // Everything below touches the scene. A dialog covers it.
  if (s.modal && a.t !== 'release' && a.t !== 'drop') return none
  // On the way there is nothing to choose, only the way itself: a click goes on, dragging looks around, zooming travels.
  if (s.away) switch (a.t) {
    case 'select': case 'toggle': return s.owner ? none : [s, [{ do: 'onward' }]]
    case 'overview': return [s, [{ do: 'skip' }]]
    case 'hover': case 'cycle': case 'fourth': return none
    // Pulling is already travelling. Only somebody who asks for the planet turns round here.
    case 'depart': if (a.by !== 'ui' && a.by !== 'key') return none
  }
  switch (a.t) {
    case 'hover': {
      // Parts only exist once the heart is open.
      const at = a.at?.kind === 'part' && !s.open ? null : a.at
      return s.owner || same(s.hover, at) ? none : [{ ...s, hover: at }, [{ do: 'hover', at }]]
    }
    case 'toggle': return [{ ...s, open: !s.open }, [{ do: 'explode', to: s.open ? 0 : 1 }]]
    case 'select': {
      const at = a.at
      if (!at && s.pick !== null) return [{ ...s, pick: null }, [{ do: 'hover', at: null }]]
      if (!at) return s.lit && !s.panel ? [{ ...s, lit: false }, [{ do: 'dark' }]] : none
      if (at.kind === 'heart') return step(s, { t: 'toggle' })
      if (at.kind === 'part') return s.open ? [{ ...s, panel: at.key }, [{ do: 'show', key: at.key }]] : none
      if (at.kind === 'memory') {
        // The keyboard walks to one memory on purpose, and a hand sees which one it is on before it pinches. The mouse chooses first.
        if (a.by === 'key' || a.by === 'hand' || s.pick === at.id) return [{ ...s, pick: at.id }, [{ do: 'memory', id: at.id }]]
        return s.pick === at.id ? none : [{ ...s, pick: at.id }, [{ do: 'pick', id: at.id }]]
      }
      return [{ ...s, lit: true, moved: true, pick: null }, [{ do: 'island', c: at.c }]]
    }
    case 'depart': {
      const asked = a.by === 'ui' || a.by === 'key'
      if (s.panel && !asked) return none
      // Whoever pulls keeps hold: the same movement that left the tree goes on through the air.
      return [{ ...START, away: true, owner: s.owner }, [...(s.panel ? [{ do: 'hide' } as Effect] : []), { do: 'explode', to: 0 }, { do: 'hover', at: null }, { do: 'dark' }, { do: 'depart', all: asked }]]
    }
    case 'cycle': return s.owner || s.open ? none : [{ ...s, lit: true, moved: true, hover: null, pick: null }, [{ do: 'hover', at: null }, { do: 'cycle', by: a.by }]]
    case 'overview': return [{ ...s, open: false, owner: null, hover: null, pick: null, lit: false, moved: false }, [{ do: 'explode', to: 0 }, { do: 'hover', at: null }, { do: 'dark' }, { do: 'home' }]]
    case 'grab': {
      if (s.owner === a.by) return none
      // A real mouse or finger is deliberate, so it may take over from a tracked hand. Never the other way round.
      if (s.owner && !(s.owner === 'hand' && a.by !== 'hand')) return none
      const fx: Effect[] = [{ do: 'hold' }]
      if (s.owner) fx.unshift({ do: 'cancel', who: s.owner })
      return [{ ...s, owner: a.by }, fx]
    }
    case 'release': case 'drop': {
      if (s.owner !== a.by) return none
      return [{ ...s, owner: null }, a.t === 'release' ? [{ do: 'throw', vx: a.vx ?? 0, vy: a.vy ?? 0 }] : [{ do: 'throw', vx: 0, vy: 0 }]]
    }
  }
  if (s.owner && s.owner !== a.by) return none
  switch (a.t) {
    case 'turn': return [s.away ? s : { ...s, moved: true }, [{ do: 'turn', dx: a.dx, dy: a.dy }]]
    case 'fourth': return [{ ...s, moved: true }, [{ do: 'fourth', d: a.d }]]
    case 'zoom': return [s.away ? s : { ...s, moved: true }, [{ do: 'zoom', f: a.f }]]
  }
}

export class Machine {
  state: State = START
  onchange: (s: State) => void = () => {}
  private run: (e: Effect) => void
  constructor(run: (e: Effect) => void) { this.run = run }
  send(a: Action) {
    const [next, fx] = step(this.state, a), changed = next !== this.state
    this.state = next
    for (const e of fx) this.run(e)
    if (changed) this.onchange(this.state)
  }
}

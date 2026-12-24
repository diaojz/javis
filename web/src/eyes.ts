/** Which of two models looks at a picture. The one for two hands searches the whole picture again as long as it finds only one,
 *  which takes twice as long. So one hand is followed by the quick model, and the other one only glances for a second hand. Pure. */
export const GLANCE = 300
/** Two hands may be missing for this long (ms) before the quick model takes over again. */
const PATIENT = 450
export class Eyes {
  private pair = -1e9; private glance = -1e9; private any = false
  /** How many hands to look for in the picture taken at `t`. */
  want(t: number): 1 | 2 {
    if (t - this.pair < PATIENT) return 2
    // Nobody there: the first hand comes first.
    if (!this.any || t - this.glance < GLANCE) return 1
    this.glance = t
    return 2
  }
  saw(t: number, hands: number) { this.any = hands > 0; if (hands > 1) this.pair = t }
}

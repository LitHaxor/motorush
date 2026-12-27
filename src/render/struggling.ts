/** Slower than this, in milliseconds a frame, and it cannot be steered. */
const HOPELESS = 50;
/** Seconds of it before anything is done: longer than another program is likely to be in the way. */
const PATIENCE = 15;

/**
 * Tells a machine that cannot draw the game from one having a bad moment.
 *
 * Only the first is ever given the plain picture, since it is given for good: at
 * anything like a playable rate the game looks the way it was meant to.
 */
export class Struggling {
  private usual = 1000 / 60;
  private slow = 0;

  /** Forget everything: nobody is riding, so how long a frame takes says nothing. */
  rest(): void {
    this.usual = 1000 / 60;
    this.slow = 0;
  }

  /** True once, on the frame it is time to give up. */
  frame(ms: number): boolean {
    if (!(ms > 0)) return false;
    // One long frame is a hitch, and says nothing about the next.
    this.usual += (Math.min(ms, 120) - this.usual) * 0.06;
    this.slow = this.usual > HOPELESS ? this.slow + ms / 1000 : Math.max(0, this.slow - ms / 250);
    if (this.slow < PATIENCE) return false;
    this.slow = 0;
    return true;
  }
}

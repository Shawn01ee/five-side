import { PhysicsConfig } from '../config/PhysicsConfig';

export interface LoopCallbacks {
  /** One fixed simulation step. */
  step(dt: number): void;
  /** Draw a frame; `alpha` (0–1) interpolates between the last two simulation states. */
  render(alpha: number, frameSeconds: number): void;
}

/**
 * Fixed-timestep loop with an accumulator and interpolated rendering.
 *
 * Simulation always advances in exact `fixedStep` increments regardless of display
 * refresh rate; catch-up after a stall is capped so the game never spirals.
 */
export class GameLoop {
  private accumulator = 0;
  private last = -1;
  private frameHandle = 0;
  private running = false;
  private _simulating = true;
  private _stepsLastFrame = 0;

  constructor(
    private readonly callbacks: LoopCallbacks,
    private readonly fixedStep: number = PhysicsConfig.fixedTimeStep,
    private readonly maxSteps: number = PhysicsConfig.maxCatchUpSteps,
  ) {}

  get stepsLastFrame(): number {
    return this._stepsLastFrame;
  }

  /** When false the simulation is frozen but frames keep rendering (pause menus). */
  set simulating(value: boolean) {
    this._simulating = value;
    if (!value) this.accumulator = 0;
  }

  get simulating(): boolean {
    return this._simulating;
  }

  /**
   * Advances by a measured frame duration. Pure with respect to the clock, which makes it
   * directly testable. Returns the number of simulation steps executed.
   */
  advance(frameSeconds: number): number {
    const frame = Math.min(Math.max(frameSeconds, 0), 0.25);
    let steps = 0;
    if (this._simulating) {
      this.accumulator += frame;
      while (this.accumulator >= this.fixedStep && steps < this.maxSteps) {
        this.callbacks.step(this.fixedStep);
        this.accumulator -= this.fixedStep;
        steps++;
      }
      // Drop the backlog after a long stall instead of fast-forwarding the match.
      if (steps >= this.maxSteps) this.accumulator = Math.min(this.accumulator, this.fixedStep);
    }
    this._stepsLastFrame = steps;
    this.callbacks.render(this._simulating ? this.accumulator / this.fixedStep : 1, frame);
    return steps;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = -1;
    const frame = (now: number): void => {
      if (!this.running) return;
      const seconds = this.last < 0 ? 0 : (now - this.last) / 1000;
      this.last = now;
      this.advance(seconds);
      this.frameHandle = requestAnimationFrame(frame);
    };
    this.frameHandle = requestAnimationFrame(frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.frameHandle);
  }
}

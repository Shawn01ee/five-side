import { clamp } from '../math/Vec';

/** Player energy (0–1). Sprinting drains it; easing off recovers it. */
export class Stamina {
  private _level = 1;

  get level(): number {
    return this._level;
  }

  consume(amount: number): void {
    this._level = clamp(this._level - Math.max(0, amount), 0, 1);
  }

  recover(amount: number): void {
    this._level = clamp(this._level + Math.max(0, amount), 0, 1);
  }

  refill(): void {
    this._level = 1;
  }
}

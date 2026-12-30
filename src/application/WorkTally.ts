import type { MatchSnapshot } from '../domain/models/MatchSnapshot';
import type { TeamSide } from '../domain/models/Types';

/** Load of an ordinary outfield player per second of match (measured, CPU against CPU). */
const ORDINARY = 0.6;

/** How much each player of a side has run, so the rogue run can tire him for it. */
export class WorkTally {
  private readonly load = new Map<number, number>();
  private seconds = 0;

  constructor(private readonly side: TeamSide) {}

  add(s: MatchSnapshot, dt: number): void {
    if (s.phase !== 'inPlay') return;
    this.seconds += dt;
    for (const p of s.players) {
      if (p.side !== this.side || p.sentOff) continue;
      this.load.set(p.id, (this.load.get(p.id) ?? 0) + dt * (p.sprinting ? 1 : p.speed > 2.5 ? 0.35 : 0.08));
    }
  }

  /** 1 for an ordinary match's running, in the order of the players. */
  get shares(): number[] {
    if (this.seconds === 0) return [];
    return [...this.load.entries()].sort((a, b) => a[0] - b[0]).map(([, load]) => load / (this.seconds * ORDINARY));
  }
}

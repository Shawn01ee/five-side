import { copyMatchSnapshot, createMatchSnapshot, type MatchSnapshot, type MatchSnapshotState } from '../../domain/models/MatchSnapshot';
import type { TeamSide } from '../../domain/models/Types';

/**
 * Short-term memory of the match as it looked over the last ~0.4 s. AI players act on
 * the world as they saw it a reaction time ago (and extrapolate from it), not on the
 * exact present — so sudden changes of direction, feints and quick passes genuinely
 * beat slower readers. Deterministic: views are recorded snapshots, no randomness.
 */
export class PerceptionMemory {
  private readonly frames: MatchSnapshotState[];
  private readonly times: Float64Array;
  private head = -1;
  private count = 0;

  constructor(
    players: number,
    private readonly capacity = 48,
  ) {
    this.frames = Array.from({ length: capacity }, () => createMatchSnapshot(players));
    this.times = new Float64Array(capacity);
  }

  /** Stores the snapshot published at the end of a step. */
  record(snapshot: MatchSnapshot, time: number): void {
    this.head = (this.head + 1) % this.capacity;
    copyMatchSnapshot(snapshot, this.frames[this.head]!);
    this.times[this.head] = time;
    this.count = Math.min(this.count + 1, this.capacity);
  }

  /** The world as seen `delay` seconds before `now` (the oldest view if beyond memory), or null if empty. */
  view(now: number, delay: number): MatchSnapshot | null {
    if (this.count === 0) return null;
    const target = now - delay;
    let idx = this.head;
    for (let i = 1; i < this.count; i++) {
      if (this.times[idx]! <= target) break;
      idx = (idx - 1 + this.capacity) % this.capacity;
    }
    return this.frames[idx]!;
  }

  clear(): void {
    this.head = -1;
    this.count = 0;
  }
}

/**
 * What an off-ball player believes the world looks like now: the true snapshot, with the
 * ball and the opponents replaced by where they were `delay` seconds ago, carried
 * forward at the velocity they had then. Steady runs are read correctly; a cut, a feint
 * or a sudden pass shows up only after the delay. The viewer's own team stays exact.
 */
export const perceivedView = (
  truth: MatchSnapshot,
  past: MatchSnapshot,
  delay: number,
  viewerSide: TeamSide,
  out: MatchSnapshotState,
): MatchSnapshot => {
  copyMatchSnapshot(truth, out);
  if (past === truth || delay <= 0) return out;
  const age = Math.max(0, truth.time - past.time);
  for (let i = 0; i < out.players.length; i++) {
    const seen = past.players[i];
    const p = out.players[i]!;
    if (!seen || p.side === viewerSide) continue;
    p.x = seen.x + seen.vx * age;
    p.z = seen.z + seen.vz * age;
    p.vx = seen.vx;
    p.vz = seen.vz;
    p.facing = seen.facing;
    p.action = seen.action;
    p.actionPhase = seen.actionPhase;
    p.actionProgress = seen.actionProgress;
    p.skillMove = seen.skillMove;
  }
  const b = past.ball;
  out.ball.x = b.x + b.vx * age;
  out.ball.z = b.z + b.vz * age;
  out.ball.y = Math.max(0, b.y + b.vy * age - 4.9 * age * age);
  out.ball.vx = b.vx;
  out.ball.vz = b.vz;
  out.ball.vy = b.vy;
  return out;
};

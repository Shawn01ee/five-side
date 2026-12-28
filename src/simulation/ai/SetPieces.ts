import type { MatchSnapshot, PlayerSnapshot, RestartType } from '../../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { AttackDirection, PlayerId } from '../../domain/models/Types';

interface Point {
  readonly x: number;
  readonly z: number;
}
/** Team-relative: u metres toward their goal, v across. */
type Spot = readonly [u: number, v: number];
/** One job at a restart: where he sets up, where he breaks to, and where he comes back to try again. */
type Job = readonly [set: Spot, go: Spot, again: Spot];

/** The first break waits until everybody is about this close to where he sets up, but no longer than `SETTLE` seconds. */
const IN_PLACE = 2.5;
const SETTLE = 1.2;
/** Everyone changes direction this often while the taker waits. */
const BEAT = 1.35;
/** After the kick the runs are finished before open play takes over. */
const FOLLOW_THROUGH = 0.9;

/**
 * The jobs of the players not taking the restart, the ones that matter most first. The runs cross
 * and the moments differ: somebody comes short inside the five metres opponents must keep, while
 * somebody else attacks the far post or the line. Away from their goal one man always stays behind
 * the ball: everybody forward means a goal against when the pass is lost.
 */
const jobsFor = (type: RestartType, u: number, v: number, L: number, W: number): readonly Job[] => {
  const s = v < 0 ? -1 : 1;
  // Away from his marker, who stands goal-side: out beyond the far post, not on to the keeper's toes.
  const farPost: Job = [[L - 6.5, -s * 2], [L - 3.2, -s * 4.3], [L - 6, -s * 1.8]];
  if (type === 'corner') {
    return [
      [[L - 2.6, s * (W - 2)], [L - 3.1, s * (W - 1.2)], [L - 1.9, s * (W - 2.6)]], // short, by the ball
      farPost,
      [[L - 8.5, s * 1.5], [L - 6.3, s * 3], [L - 9, -s * 0.5]], // edge of the area, for the shot
    ];
  }
  if (type === 'goalClearance') {
    // One wing comes short while the other goes long, then they change over.
    return [
      [[-L + 3.5, 4.5], [-L + 3, -4.5], [-L + 3, 4.5]], // the last man, beside his keeper
      [[-L + 12.5, -(W - 2)], [-L + 11, -(W - 1.5)], [-L + 15, -(W - 3)]],
      [[-L + 12.5, W - 2], [-L + 15, W - 3], [-L + 11, W - 1.5]],
      [[1, 0], [4, -3.5], [-1, 3]],
    ];
  }
  const outlet: Job = [[u - 2.6, v - s * 1.8], [u - 3.2, v - s * 1], [u - 1.8, v - s * 2.7]]; // safe, behind the ball
  if (u < 0) {
    // In our own half: nothing clever. Two safe men behind and across, one far up the line.
    return [
      [[u - 2.6, v - s * 2], [u - 3, v - s * 3.2], [u - 1.6, v - s * 2.8]],
      [[u - 2, -s * 1], [u - 3.5, s * 0.5], [u - 1.5, -s * 3]],
      [[u + 9, v - s * 1.8], [u + 13, v - s * 3.5], [u + 8, v - s * 1.5]],
    ];
  }
  if (u > L - 8) return [outlet, farPost, [[L - 8, s * 0.5], [L - 6, s * 2.5], [L - 8.5, -s * 1.5]]];
  return [
    outlet,
    [[u + 3, v - s * 5], [u + 8, Math.abs(v) > W - 3 ? s * (W - 1.6) : v - s * 3], [u + 3.5, v - s * 4]], // in behind
    [[u - 5, -s * 1], [u - 4, v - s * 6.5], [u - 5.5, -s * 2.5]], // the last man, always behind the ball
  ];
};

/**
 * Attacking a kick-in, corner, free kick or goal clearance: who does which job, and where he is
 * going right now. Without it everybody walks to his formation spot and waits there.
 */
export class SetPieces {
  private readonly jobOf = new Map<PlayerId, Job>();
  private key = '';
  private readyAt = -1;
  private breakAt = -1;
  private kickedAt = -99;
  private dir: AttackDirection = 1;

  constructor(private readonly pitch: PitchGeometry) {}

  reset(): void {
    this.jobOf.clear();
    this.key = '';
    this.readyAt = -1;
    this.breakAt = -1;
    this.kickedAt = -99;
  }

  /** Our restart is waiting to be taken. */
  waiting(s: MatchSnapshot, mine: readonly PlayerSnapshot[], dir: AttackDirection, time: number): void {
    const r = s.restart;
    if (!r.type) return;
    this.dir = dir;
    // Until the taker is named it will be whoever is nearest: he goes to the ball, the others to their jobs.
    const outfield = mine.filter((p) => !p.isGoalkeeper);
    const near = (p: PlayerSnapshot): number => Math.hypot(p.x - r.spotX, p.z - r.spotZ);
    const taker = r.takerId ?? (r.type === 'goalClearance' ? null : [...outfield].sort((a, b) => near(a) - near(b))[0]?.id ?? null);
    const others = outfield.filter((p) => p.id !== taker);
    const key = `${r.type}:${r.spotX.toFixed(1)}:${r.spotZ.toFixed(1)}:${others.map((p) => p.id).join()}`;
    if (key !== this.key) {
      this.key = key;
      this.assign(others, jobsFor(r.type, r.spotX * dir, r.spotZ * dir, this.pitch.halfLength, this.pitch.halfWidth));
    }
    if (!r.takerReady) this.readyAt = this.breakAt = -1;
    else if (this.readyAt < 0) this.readyAt = time;
    if (this.readyAt >= 0 && this.breakAt < 0) {
      const settled = others.every((p) => {
        const job = this.jobOf.get(p.id);
        if (!job) return true;
        const spot = this.place(job[0]);
        return Math.hypot(p.x - spot.x, p.z - spot.z) < IN_PLACE;
      });
      if (settled || time - this.readyAt > SETTLE) this.breakAt = time;
    }
    this.kickedAt = time;
  }

  /** Where he should be going now, or null when he has no job at this restart. */
  target(id: PlayerId, time: number): Point | null {
    const job = this.jobOf.get(id);
    if (!job) return null;
    const beat = this.breakAt < 0 ? 0 : 1 + (Math.floor((time - this.breakAt) / BEAT) % 2);
    return this.place(job[beat]!);
  }

  /** The run he is still finishing just after the kick, or null. */
  finishing(id: PlayerId, time: number): Point | null {
    if (time - this.kickedAt > FOLLOW_THROUGH) return null;
    const job = this.jobOf.get(id);
    return job ? this.place(job[1]) : null;
  }

  private place([u, v]: Spot): Point {
    return this.pitch.clampToPlayable(u * this.dir, v * this.dir, -0.8);
  }

  /** The cheapest way to share the jobs out: the least running in total to the starting spots. */
  private assign(players: readonly PlayerSnapshot[], all: readonly Job[]): void {
    this.jobOf.clear();
    const jobs = all.slice(0, players.length);
    let best = Infinity;
    let pick: readonly number[] = [];
    const search = (used: readonly number[], cost: number): void => {
      if (cost >= best) return;
      const p = players[used.length];
      if (used.length === jobs.length || !p) {
        best = cost;
        pick = used;
        return;
      }
      jobs.forEach((job, i) => {
        if (used.includes(i)) return;
        const spot = this.place(job[0]);
        search([...used, i], cost + Math.hypot(p.x - spot.x, p.z - spot.z));
      });
    };
    search([], 0);
    pick.forEach((job, i) => this.jobOf.set(players[i]!.id, jobs[job]!));
  }
}

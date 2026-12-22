import { clamp } from '../../domain/math/Vec';
import type { MatchSnapshot } from '../../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { TeamSide } from '../../domain/models/Types';
import { arrivalTime } from '../physics/SpatialQueries';

/** Nominal outfield and goalkeeper running speeds for the map (m/s). */
const OUTFIELD_SPEED = 6.6;
const KEEPER_SPEED = 4.6;
/** Softness of the contest: a 0.35 s arrival advantage is about a 73 % claim on the cell. */
const SOFTNESS = 0.35;

/**
 * Who owns each part of the pitch: an influence ("pitch control") map built from
 * arrival times. For every grid cell, the fastest player of each side gets there at
 * `tHome` / `tAway` (acceleration-aware, from his current velocity); the cell's control
 * is a logistic of the difference, so space between two players is shared, space next
 * to one is his, and a runner owns more ground ahead of him than behind.
 *
 * It answers "where is there room?" for support positions, runs and pressing, instead
 * of only measuring the distance to the nearest opponent. Updated at the tactics rate;
 * allocation-free after construction.
 */
export class SpaceControl {
  readonly cols: number;
  readonly rows: number;
  private readonly cell: number;
  private readonly halfL: number;
  private readonly halfW: number;
  private readonly home: Float32Array;
  private readonly tHome: Float32Array;
  private readonly tAway: Float32Array;

  constructor(pitch: PitchGeometry, cellSize = 1.5) {
    this.halfL = pitch.halfLength;
    this.halfW = pitch.halfWidth;
    this.cell = cellSize;
    this.cols = Math.ceil((2 * this.halfL) / cellSize);
    this.rows = Math.ceil((2 * this.halfW) / cellSize);
    const n = this.cols * this.rows;
    this.home = new Float32Array(n).fill(0.5);
    this.tHome = new Float32Array(n);
    this.tAway = new Float32Array(n);
  }

  update(s: MatchSnapshot): void {
    this.tHome.fill(Infinity);
    this.tAway.fill(Infinity);
    for (const p of s.players) {
      if (p.sentOff) continue;
      const speed = p.isGoalkeeper ? KEEPER_SPEED : OUTFIELD_SPEED;
      const t = p.side === 'home' ? this.tHome : this.tAway;
      for (let r = 0; r < this.rows; r++) {
        const z = -this.halfW + (r + 0.5) * this.cell;
        for (let c = 0; c < this.cols; c++) {
          const i = r * this.cols + c;
          const at = arrivalTime(p, -this.halfL + (c + 0.5) * this.cell, z, speed);
          if (at < t[i]!) t[i] = at;
        }
      }
    }
    for (let i = 0; i < this.home.length; i++) {
      this.home[i] = 1 / (1 + Math.exp(-(this.tAway[i]! - this.tHome[i]!) / SOFTNESS));
    }
  }

  private index(x: number, z: number): number {
    const c = clamp(Math.floor((x + this.halfL) / this.cell), 0, this.cols - 1);
    const r = clamp(Math.floor((z + this.halfW) / this.cell), 0, this.rows - 1);
    return r * this.cols + c;
  }

  /** How much of the point `side` controls, 0 (theirs) to 1 (ours). */
  control(side: TeamSide, x: number, z: number): number {
    const h = this.home[this.index(x, z)]!;
    return side === 'home' ? h : 1 - h;
  }

  /** Seconds before `side`'s fastest player can be at the point. */
  arrival(side: TeamSide, x: number, z: number): number {
    return (side === 'home' ? this.tHome : this.tAway)[this.index(x, z)]!;
  }

  /** Share of the pitch `side` controls (0..1), for analytics. */
  share(side: TeamSide): number {
    let sum = 0;
    for (let i = 0; i < this.home.length; i++) sum += this.home[i]!;
    const h = sum / this.home.length;
    return side === 'home' ? h : 1 - h;
  }
}

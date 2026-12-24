import { ReplayConfig } from '../config/ReplayConfig';
import type { GameEventMap } from '../domain/events/GameEvents';
import { copyMatchSnapshot, createMatchSnapshot, type MatchSnapshot, type MatchSnapshotState } from '../domain/models/MatchSnapshot';
import type { TeamSide } from '../domain/models/Types';

/** The match events the renderer and the sound react to, kept so a replay can play them again. */
export type ReplayEventType = 'BallKicked' | 'ShotSaved' | 'BallHitPost' | 'NetImpact' | 'GoalScored';
export type ReplayEvent = {
  [K in ReplayEventType]: { readonly time: number; readonly type: K; readonly payload: GameEventMap[K] };
}[ReplayEventType];

/** A stretch of the match to show again. The frames are the recorder's own: valid until it records again. */
export interface ReplayClip {
  readonly frames: readonly MatchSnapshot[];
  readonly events: readonly ReplayEvent[];
  /** Match time of the first frame, of the goal, and of the last frame. */
  readonly start: number;
  readonly goalTime: number;
  readonly end: number;
}

type ReplayConfigShape = { readonly [K in keyof typeof ReplayConfig]: number };

/**
 * Keeps the last few seconds of the match in a fixed ring of preallocated snapshots (no
 * allocation while recording, RAM only), and cuts the clip of a goal out of it.
 */
export class ReplayRecorder {
  private readonly ring: MatchSnapshotState[];
  private written = 0;
  private lastSampled = -Infinity;
  private goal: { readonly time: number; readonly side: TeamSide } | null = null;
  private frozen = false;
  private events: ReplayEvent[] = [];

  constructor(playerCount: number, private readonly cfg: ReplayConfigShape = ReplayConfig) {
    const capacity = Math.ceil((cfg.leadMax + cfg.tail + 1) * cfg.sampleHz) + 4;
    this.ring = Array.from({ length: capacity }, () => createMatchSnapshot(playerCount));
  }

  get capacity(): number {
    return this.ring.length;
  }

  get hasGoal(): boolean {
    return this.goal !== null;
  }

  get frameCount(): number {
    return Math.min(this.written, this.ring.length);
  }

  /** Forgets everything (new match, new half, or the clip has been shown). */
  reset(): void {
    this.written = 0;
    this.lastSampled = -Infinity;
    this.goal = null;
    this.frozen = false;
    this.events.length = 0;
  }

  /** Called after every simulation step; keeps one snapshot per 1 / sampleHz seconds. */
  sample(s: MatchSnapshot): void {
    if (this.frozen) return;
    if (s.time < this.lastSampled) this.reset();
    if (this.goal && s.time > this.goal.time + this.cfg.tail) {
      this.frozen = true;
      return;
    }
    if (s.time - this.lastSampled < 1 / this.cfg.sampleHz - 1e-6) return;
    this.lastSampled = s.time;
    copyMatchSnapshot(s, this.ring[this.written % this.ring.length]!);
    this.written++;
  }

  /** The ball crossed the line: keep recording for the tail, then stop. */
  markGoal(side: TeamSide, time: number): void {
    if (!this.frozen) this.goal = { time, side };
  }

  note(event: ReplayEvent): void {
    if (this.frozen) return;
    this.events.push(event);
    const oldest = event.time - (this.cfg.leadMax + this.cfg.tail + 2);
    let drop = 0;
    while (drop < this.events.length && this.events[drop]!.time < oldest) drop++;
    if (drop > 0) this.events.splice(0, drop);
  }

  /**
   * The goal, with its run-up: back to where the scoring side won the ball (plus a little
   * context), never further than leadMax, never across a stoppage, never shorter than leadMin.
   * Null when there is no goal or too little recorded to be worth showing.
   */
  clip(): ReplayClip | null {
    const goal = this.goal;
    if (!goal || this.written === 0) return null;
    const cap = this.ring.length;
    const first = Math.max(0, this.written - cap);
    const at = (k: number): MatchSnapshotState => this.ring[k % cap]!;
    let g = -1;
    for (let k = first; k < this.written; k++) {
      if (at(k).time >= goal.time) {
        g = k;
        break;
      }
    }
    if (g < 0) return null;
    let last = g;
    while (last + 1 < this.written && at(last + 1).time <= goal.time + this.cfg.tail) last++;

    const limit = goal.time - this.cfg.leadMax;
    let boundary = g;
    for (let k = g - 1; k >= first; k--) {
      const f = at(k);
      if (f.time < limit || f.phase !== 'inPlay') break;
      boundary = k;
    }
    const other: TeamSide = goal.side === 'home' ? 'away' : 'home';
    let k = g - 1;
    while (k >= boundary && at(k).possession.teamInPossession !== other) k--;
    let start = Math.max(boundary, k + 1 - Math.round(this.cfg.context * this.cfg.sampleHz));
    while (start > boundary && at(start).time > goal.time - this.cfg.leadMin) start--;

    if (at(last).time - at(start).time < this.cfg.minClip) return null;
    const frames: MatchSnapshot[] = [];
    for (let i = start; i <= last; i++) frames.push(at(i));
    const startTime = frames[0]!.time;
    const endTime = frames[frames.length - 1]!.time;
    const events = this.events.filter((e) => e.time >= startTime && e.time <= endTime);
    return { frames, events, start: startTime, goalTime: goal.time, end: endTime };
  }
}

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/**
 * Plays a clip back: a playhead in match time that runs at normal speed, eases into slow
 * motion for the final strike and out again, and yields the two frames to interpolate.
 */
export class ReplayPlayer {
  private t: number;
  private index = 0;
  private nextEvent = 0;
  private ended = false;

  constructor(readonly clip: ReplayClip, private readonly cfg: ReplayConfigShape = ReplayConfig) {
    this.t = clip.start;
  }

  get done(): boolean {
    return this.ended;
  }

  get time(): number {
    return this.t;
  }

  /** 0 at the start of the clip, 1 at its end. */
  get progress(): number {
    const span = this.clip.end - this.clip.start;
    return span > 0 ? Math.min(1, (this.t - this.clip.start) / span) : 1;
  }

  /** Playback speed at the playhead: 1, or the slow-motion speed around the goal. */
  get speed(): number {
    const c = this.cfg;
    const rel = this.t - this.clip.goalTime;
    const enter = smooth((rel + c.slowBefore + c.slowRamp) / c.slowRamp);
    const leave = 1 - smooth((rel - c.slowAfter) / c.slowRamp);
    return 1 + (c.slowSpeed - 1) * enter * leave;
  }

  get previous(): MatchSnapshot {
    return this.clip.frames[this.index]!;
  }

  get current(): MatchSnapshot {
    const frames = this.clip.frames;
    return frames[Math.min(this.index + 1, frames.length - 1)]!;
  }

  /** How far the playhead is from the previous frame to the current one. */
  get alpha(): number {
    const a = this.previous.time;
    const b = this.current.time;
    return b > a ? Math.min(1, Math.max(0, (this.t - a) / (b - a))) : 1;
  }

  advance(dt: number): void {
    if (this.ended) return;
    this.t = Math.min(this.clip.end, this.t + dt * this.speed);
    const frames = this.clip.frames;
    while (this.index + 2 < frames.length && frames[this.index + 1]!.time <= this.t) this.index++;
    if (this.t >= this.clip.end) this.ended = true;
  }

  /** Events whose time the playhead has passed since the last call. */
  takeEvents(out: ReplayEvent[]): void {
    const events = this.clip.events;
    while (this.nextEvent < events.length && events[this.nextEvent]!.time <= this.t) out.push(events[this.nextEvent++]!);
  }

  skip(): void {
    this.t = this.clip.end;
    this.index = Math.max(0, this.clip.frames.length - 2);
    this.ended = true;
  }
}

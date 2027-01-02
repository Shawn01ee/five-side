import type { IRandom } from '../../domain/math/SeededRandom';
import { clamp } from '../../domain/math/Vec';
import type { MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { AttackDirection, PlayerId, TeamSide } from '../../domain/models/Types';
import { passLaneRisk } from '../physics/SpatialQueries';
import type { PatternPass } from './AttackPatterns';
import type { MovementStyle, RunKind } from './MovementStyles';
import type { SpaceControl } from './SpaceControl';

/** Team-relative point: u toward their goal, v across. */
interface Leg {
  readonly u: number;
  readonly v: number;
}

interface Run {
  readonly kind: RunKind;
  readonly slot: 'deep' | 'link';
  readonly legs: readonly Leg[];
  readonly until: number;
  /** For a give-and-go: the only man who is offered the return. */
  readonly from: PlayerId | null;
  leg: number;
  arrivedAt: number;
}

interface Idea {
  readonly player: PlayerSnapshot;
  readonly kind: RunKind;
  readonly slot: 'deep' | 'link';
  readonly legs: readonly Leg[];
  readonly partner?: { readonly player: PlayerSnapshot; readonly legs: readonly Leg[] };
}

export interface RunSituation {
  readonly snapshot: MatchSnapshot;
  readonly mine: readonly PlayerSnapshot[];
  readonly theirs: readonly PlayerSnapshot[];
  readonly dir: AttackDirection;
  readonly carrier: PlayerSnapshot | undefined;
  /** Their last outfield line, in our attacking direction. */
  readonly lineU: number;
  readonly time: number;
  /** Seconds between runs in behind (formation) and between runs that offer an option. */
  readonly deepEvery: number;
  readonly linkEvery: number;
  /** × each style's chance of going after a pass. */
  readonly giveAndGo: number;
  /** The return of a give-and-go is offered with at most this much risk in the lane, and at least this much room. */
  readonly returnLane: number;
  readonly returnRoom: number;
  /** On a counter two men are already away: nobody else leaves. */
  readonly countering: boolean;
  /** Players who already have a job: they are left alone. */
  readonly busy: ReadonlySet<PlayerId>;
}

/** × a run that ends right in front of their goal is worth this much more than one that ends far from it. */
const DANGER = 0.8;
/** Below this nobody bothers: a run that does not suit the man is not made for want of a better one. */
const WORTH_IT = 0.27;
/** From this share of the half length on, the ball is close enough to attack the goal. */
const ARRIVE_FROM = 0.32;
const LINK: ReadonlySet<RunKind> = new Set<RunKind>(['pocket', 'swap']);
const PLANNED: readonly RunKind[] = ['arrive', 'behind', 'diagonal', 'checkSpin', 'overlap', 'underlap', 'pocket', 'swap'];
const PASS_SPEED = 11;
/** Having won the ball the team finds its shape for this long before anybody runs (s). */
const SETTLE = 0.6;

/**
 * Off-ball runs with some imagination. Two things go on at once at most: one man goes deep and
 * one offers something short, so the carrier has a choice and somebody always stays home. Who
 * goes and how depends on the player (`MovementStyle`), on where there is room and a lane, and
 * on what the team has just done: a run that was used a moment ago is worth less.
 */
export class RunBook {
  private readonly runs = new Map<PlayerId, Run>();
  /** How stale each idea is, by kind (team) and by player and kind: 1 = just used, 0 = fresh. */
  private readonly usedAt = new Map<string, number>();
  private nextDeep = 0;
  private nextLink = 0;
  private seenPasser: PlayerId | null = null;
  private stopped = true;
  private pass: { carrierId: PlayerId; pass: PatternPass } | null = null;
  private _coverId: PlayerId | null = null;

  constructor(
    private readonly side: TeamSide,
    private readonly pitch: PitchGeometry,
    private readonly space: SpaceControl,
    private readonly rng: IRandom,
    private readonly styleOf: (p: PlayerSnapshot) => MovementStyle,
  ) {}

  reset(): void {
    this.runs.clear();
    this.usedAt.clear();
    this.nextDeep = 0;
    this.nextLink = 0;
    this.stop();
  }

  /** The ball is lost or dead: everybody drops what he was doing. */
  stop(): void {
    this.runs.clear();
    this.stopped = true;
    this.seenPasser = null;
    this.pass = null;
    this._coverId = null;
  }

  kindOf(id: PlayerId): RunKind | null {
    return this.runs.get(id)?.kind ?? null;
  }

  /** Where `id` is running to, in team-relative metres. */
  targetFor(id: PlayerId): Leg | null {
    const run = this.runs.get(id);
    return run ? run.legs[run.leg]! : null;
  }

  /** Who minds the back while the fixo is away. */
  get coverId(): PlayerId | null {
    return this._coverId;
  }

  /** The ball to play when a runner has come free. */
  passFor(id: PlayerId): PatternPass | null {
    return this.pass?.carrierId === id ? this.pass.pass : null;
  }

  update(k: RunSituation): void {
    if (this.stopped) {
      this.stopped = false;
      this.nextDeep = Math.max(this.nextDeep, k.time + SETTLE);
      this.nextLink = Math.max(this.nextLink, k.time + SETTLE);
    }
    this.advance(k);
    if (!k.countering) {
      this.followPass(k);
      if (k.carrier && !k.carrier.isGoalkeeper) this.plan(k);
    }
    this._coverId = this.findCover(k);
    this.pass = this.offer(k);
  }

  // -------------------------------------------------------------------------

  private advance(k: RunSituation): void {
    const poss = k.snapshot.possession;
    for (const [id, run] of this.runs) {
      const p = k.mine.find((m) => m.id === id);
      const target = poss.state === 'pass' ? poss.intendedReceiverId : poss.ownerId;
      if (!p || p.isHumanControlled || k.busy.has(id) || target === id || k.time >= run.until) {
        this.runs.delete(id);
        continue;
      }
      const leg = run.legs[run.leg]!;
      if (Math.hypot(p.x * k.dir - leg.u, p.z * k.dir - leg.v) > 1.1) continue;
      if (run.leg < run.legs.length - 1) run.leg++;
      else if (run.arrivedAt < 0) run.arrivedAt = k.time;
      // In a pocket he waits a moment for the ball; anywhere else he is gone.
      else if (k.time - run.arrivedAt > (run.kind === 'pocket' ? 0.9 : run.kind === 'arrive' ? 1.2 : 0.35)) this.runs.delete(id);
    }
  }

  /** Pass and move: the passer may go past his man and ask for it back. */
  private followPass(k: RunSituation): void {
    const poss = k.snapshot.possession;
    if (poss.state !== 'pass') {
      this.seenPasser = null;
      return;
    }
    const passer = k.mine.find((p) => p.id === poss.lastTouchId);
    const to = k.mine.find((p) => p.id === poss.intendedReceiverId);
    if (!passer || !to || this.seenPasser === passer.id) return;
    this.seenPasser = passer.id;
    if (!this.available(k, passer) || this.count('deep') > 0 || to.isGoalkeeper) return;
    // The last man goes only while his team is already up the pitch.
    if (passer.role === 'FIX' && (passer.x * k.dir < 0 || !this.sitter(k, passer.id))) return;
    if (this.fixoAway(k)) return;
    if (!this.rng.chance(clamp(this.styleOf(passer).runs.giveGo * k.giveAndGo, 0, 1))) return;
    const L = this.pitch.halfLength;
    const W = this.pitch.halfWidth;
    const pu = passer.x * k.dir;
    const pv = passer.z * k.dir;
    const u = Math.min(pu + 6.5, L - 2.4);
    if (u - pu < 3) return;
    let best: Leg | null = null;
    let most = k.returnRoom - 0.03;
    for (const dv of [-3.2, -1.2, 1.2, 3.2]) {
      const v = clamp(pv + dv, -W + 1.2, W - 1.2);
      const open = this.control(k, u, v) - 0.25 * this.lane(k, to, u, v);
      if (open > most) {
        most = open;
        best = { u, v };
      }
    }
    if (best) this.start(k, passer, 'giveGo', 'deep', [best], 2.2, to.id);
  }

  private plan(k: RunSituation): void {
    const carrier = k.carrier!;
    // Deep in our own end nobody runs away from the ball: they come and help.
    const deep = k.time >= this.nextDeep && this.count('deep') === 0 && carrier.x * k.dir > -this.pitch.halfLength * 0.55;
    // Near their goal it is time to arrive in the area, not to come away from it.
    const link = k.time >= this.nextLink && this.count('link') === 0 && carrier.x * k.dir < this.pitch.halfLength * 0.45;
    // With the ball near their goal somebody is always on his way into the area (one is enough: a man
    // already up there on another errand, such as the far post, counts).
    const there = k.mine.some((p) => k.busy.has(p.id) && p.id !== carrier.id && p.x * k.dir > this.pitch.halfLength - 7);
    const arrive = this.count('deep') === 0 && !there && carrier.x * k.dir > this.pitch.halfLength * ARRIVE_FROM;
    if ((!deep && !link && !arrive) || this.fixoAway(k)) return;
    const spearhead = this.spearhead(k);
    let best: Idea | null = null;
    let top = WORTH_IT;
    for (const p of k.mine) {
      if (p.id === carrier.id || !this.available(k, p)) continue;
      const style = this.styleOf(p);
      for (const kind of PLANNED) {
        const isLink = LINK.has(kind);
        if (style.runs[kind] <= 0 || (kind === 'arrive' ? !arrive : isLink ? !link : !deep)) continue;
        // The fixo leaves his post only to come round the outside, and only in their half.
        if (p.role === 'FIX' && (kind !== 'overlap' || carrier.x * k.dir < 0 || this.runs.size > 0 || !this.sitter(k, p.id))) continue;
        // Somebody keeps their last line busy: the man furthest forward comes short only while another goes long.
        if (isLink && p.id === spearhead && this.count('deep') === 0) continue;
        const idea = this.imagine(k, carrier, p, kind);
        if (!idea) continue;
        const end = idea.legs[idea.legs.length - 1]!;
        const room = this.control(k, end.u, end.v);
        const value = style.runs[kind] * (0.25 + room) * (1.15 - this.lane(k, carrier, end.u, end.v)) * (1 + DANGER * this.danger(end)) * this.fresh(k.time, p.id, kind) * (0.75 + 0.5 * this.rng.next());
        if (value > top) {
          top = value;
          best = idea;
        }
      }
    }
    if (!best) return;
    this.start(k, best.player, best.kind, best.slot, best.legs, 2.6, null);
    if (best.partner) this.start(k, best.partner.player, best.kind, 'deep', best.partner.legs, 2.6, null);
  }

  /** The run `p` would make, or null when the situation does not call for it. */
  private imagine(k: RunSituation, carrier: PlayerSnapshot, p: PlayerSnapshot, kind: RunKind): Idea | null {
    const L = this.pitch.halfLength;
    const W = this.pitch.halfWidth;
    const deepest = L - 2.2;
    const pu = p.x * k.dir;
    const pv = p.z * k.dir;
    const cu = carrier.x * k.dir;
    const cv = carrier.z * k.dir;
    const far = Math.hypot(pu - cu, pv - cv);
    const wing = pv >= 0 ? 1 : -1;
    const flank = cv >= 0 ? 1 : -1;
    const across = (v: number): number => clamp(v, -W + 1.2, W - 1.2);
    const idea = (...legs: Leg[]): Idea => ({ player: p, kind, slot: LINK.has(kind) ? 'link' : 'deep', legs });

    switch (kind) {
      case 'arrive': {
        let spot: Leg | null = null;
        let most = 0.2;
        for (const s of [{ u: deepest, v: -flank * 1.7 }, { u: deepest, v: flank * 1.5 }, { u: L - 5.5, v: -flank * 1.2 }, { u: L - 5.5, v: flank * 2.6 }]) {
          const move = Math.hypot(s.u - pu, s.v - pv);
          if (Math.hypot(s.u - cu, s.v - cv) < 3 || move > 9) continue;
          const value = this.control(k, s.u, s.v) - 0.5 * this.lane(k, carrier, s.u, s.v) - 0.03 * move;
          if (value > most) {
            most = value;
            spot = s;
          }
        }
        return spot ? idea(spot) : null;
      }
      case 'behind': {
        const u = Math.min(Math.max(pu + 5, k.lineU + 2.5), deepest);
        return pu < cu - 2 || u - pu < 3 ? null : idea({ u, v: across(pv * 0.85) });
      }
      case 'diagonal': {
        const u = Math.min(Math.max(pu + 3.5, k.lineU + 2), deepest);
        // From the wing to the far side of the goal; from the middle out to the side without the ball.
        const v = Math.abs(pv) > W * 0.3 ? -wing * 1.8 : -flank * W * 0.55;
        return pu < cu - 2 || u - pu < 2.5 || Math.abs(v - pv) < 4 ? null : idea({ u, v: across(v) });
      }
      case 'checkSpin': {
        if (pu < cu + 3 || far < 5.5) return null;
        const marker = this.nearest(k, p);
        if (!marker || marker.distance > 3.5) return null;
        const away = pv >= marker.v ? 1 : -1;
        const u = Math.min(Math.max(pu + 3, k.lineU + 2), deepest);
        const come = { u: pu + ((cu - pu) / far) * 2.8, v: pv + ((cv - pv) / far) * 2.8 };
        return u - come.u < 3 ? null : idea(come, { u, v: across(pv + away * 2.8) });
      }
      case 'overlap': {
        if (Math.abs(cv) < W * 0.2 || Math.abs(cv) > W - 2.6 || pu > cu - 0.5 || far > 9 || cu + 5 > deepest) return null;
        const v = flank * Math.min(W - 1, Math.abs(cv) + 2.6);
        return idea({ u: cu + 0.5, v }, { u: Math.min(cu + 7, deepest), v });
      }
      case 'underlap': {
        if (Math.abs(cv) < W * 0.3 || pu > cu + 3 || far > 10 || pv * flank > Math.abs(cv) - 1 || cu + 4 > deepest) return null;
        return idea({ u: Math.min(cu + 6.5, deepest), v: cv * 0.3 });
      }
      case 'pocket': {
        let spot: Leg | null = null;
        let most = 0.45;
        for (const back of [1.8, 3.6, 5.5]) {
          const u = k.lineU - back;
          if (u < cu + 1) continue;
          for (const share of [-0.55, -0.25, 0, 0.25, 0.55]) {
            const v = share * W;
            const d = Math.hypot(u - cu, v - cv);
            const move = Math.hypot(u - pu, v - pv);
            if (d < 3.5 || d > 11 || move < 2 || move > 9) continue;
            const value = this.control(k, u, v) - 0.4 * this.lane(k, carrier, u, v);
            if (value > most) {
              most = value;
              spot = { u, v };
            }
          }
        }
        return spot ? idea(spot) : null;
      }
      case 'swap': {
        if (this.runs.size > 0) return null;
        for (const q of k.mine) {
          if (q.id === p.id || q.id === carrier.id || q.role === 'FIX' || !this.available(k, q)) continue;
          const qu = q.x * k.dir;
          const qv = q.z * k.dir;
          if (Math.abs(qv - pv) < 4 || Math.hypot(qu - pu, qv - pv) > 12) continue;
          // He comes short into the other's lane while the other goes long into his.
          const short = { u: Math.min(Math.max(cu + 3, pu - 2.5), deepest), v: across(qv * 0.8) };
          const long = { u: Math.min(Math.max(qu + 3, k.lineU + 1.5), deepest), v: across(pv * 0.8) };
          return { ...idea(short), partner: { player: q, legs: [long] } };
        }
        return null;
      }
      default:
        return null;
    }
  }

  private start(k: RunSituation, p: PlayerSnapshot, kind: RunKind, slot: 'deep' | 'link', legs: readonly Leg[], seconds: number, from: PlayerId | null): void {
    this.runs.set(p.id, { kind, slot, legs, until: k.time + seconds, from, leg: 0, arrivedAt: -1 });
    this.usedAt.set(kind, k.time);
    this.usedAt.set(`${p.id}:${kind}`, k.time);
    if (slot === 'deep') this.nextDeep = k.time + k.deepEvery * (0.75 + 0.5 * this.rng.next());
    else this.nextLink = k.time + k.linkEvery * (0.75 + 0.5 * this.rng.next());
  }

  /**
   * The return of a give-and-go, once he is on his way with room in front of him and a clear lane. Only
   * that: the carrier sees every other runner anyway, and pressing him to use them lost the ball in midfield.
   */
  private offer(k: RunSituation): { carrierId: PlayerId; pass: PatternPass } | null {
    const carrier = k.carrier;
    if (!carrier || carrier.isGoalkeeper) return null;
    for (const [id, run] of this.runs) {
      if (run.kind !== 'giveGo' || run.from !== carrier.id) continue;
      const p = k.mine.find((m) => m.id === id)!;
      const end = run.legs[run.leg]!;
      const left = Math.hypot(end.u - p.x * k.dir, end.v - p.z * k.dir);
      // Only for a man who is really on his way: his speed toward the spot, in m/s.
      const toward = left > 0.1 ? ((end.u - p.x * k.dir) * p.vx * k.dir + (end.v - p.z * k.dir) * p.vz * k.dir) / left : 0;
      if (left > 1.6 && toward < 2.5) continue;
      if (this.lane(k, carrier, end.u, end.v) > k.returnLane || this.control(k, end.u, end.v) < k.returnRoom) continue;
      // Into the space while he still has it ahead of him, to feet once he is there.
      return { carrierId: carrier.id, pass: { receiverId: id, style: left > 2.5 && end.u > carrier.x * k.dir + 2 ? 'through' : 'ground' } };
    }
    return null;
  }

  /** With the fixo gone forward, the team-mate nearest our goal (not running himself) sits in for him. */
  private findCover(k: RunSituation): PlayerId | null {
    const fixo = k.mine.find((p) => p.role === 'FIX');
    if (!fixo || !this.runs.has(fixo.id)) return null;
    // Whoever has started to cover sees it through, unless the ball comes to him.
    const now = k.mine.find((p) => p.id === this._coverId);
    return now && this.canSit(k, now, fixo.id) ? now.id : (this.sitter(k, fixo.id)?.id ?? null);
  }

  private fixoAway(k: RunSituation): boolean {
    return k.mine.some((p) => p.role === 'FIX' && this.runs.has(p.id));
  }

  /** Our man furthest forward (not the carrier). */
  private spearhead(k: RunSituation): PlayerId | null {
    let first: PlayerSnapshot | null = null;
    for (const p of k.mine) {
      if (p.isGoalkeeper || p.id === k.carrier?.id) continue;
      if (!first || p.x * k.dir > first.x * k.dir) first = p;
    }
    return first?.id ?? null;
  }

  private canSit(k: RunSituation, p: PlayerSnapshot, fixoId: PlayerId): boolean {
    return !p.isGoalkeeper && p.id !== fixoId && p.id !== k.carrier?.id && p.id !== k.snapshot.possession.intendedReceiverId &&
      !p.isHumanControlled && !this.runs.has(p.id) && !k.busy.has(p.id);
  }

  private sitter(k: RunSituation, fixoId: PlayerId): PlayerSnapshot | null {
    let pick: PlayerSnapshot | null = null;
    for (const p of k.mine) if (this.canSit(k, p, fixoId) && (!pick || p.x * k.dir < pick.x * k.dir)) pick = p;
    return pick;
  }

  private available(k: RunSituation, p: PlayerSnapshot): boolean {
    return !p.isGoalkeeper && !p.isHumanControlled && p.stamina > 0.3 && !this.runs.has(p.id) && !k.busy.has(p.id);
  }

  private count(slot: 'deep' | 'link'): number {
    let n = 0;
    for (const run of this.runs.values()) if (run.slot === slot) n++;
    return n;
  }

  /** 1 for something not seen lately, down to about a seventh for what he has only just done. */
  private fresh(time: number, id: PlayerId, kind: RunKind): number {
    if (kind === 'arrive') return 1; // attacking the goal never gets old
    const since = (key: string, over: number): number => clamp((time - (this.usedAt.get(key) ?? -99)) / over, 0, 1);
    return (0.55 + 0.45 * since(kind, 8)) * (0.25 + 0.75 * since(`${id}:${kind}`, 15));
  }

  /** How close a point is to their goal: 1 on the line, 0 from the halfway line back. */
  private danger(at: Leg): number {
    const L = this.pitch.halfLength;
    return clamp(1 - Math.hypot(L - at.u, at.v * 0.6) / L, 0, 1);
  }

  private control(k: RunSituation, u: number, v: number): number {
    return this.space.control(this.side, u * k.dir, v * k.dir);
  }

  private lane(k: RunSituation, from: PlayerSnapshot, u: number, v: number): number {
    return clamp(passLaneRisk(from, { x: u * k.dir, z: v * k.dir }, PASS_SPEED, k.theirs, false), 0, 1);
  }

  private nearest(k: RunSituation, p: PlayerSnapshot): { distance: number; v: number } | null {
    let best: { distance: number; v: number } | null = null;
    for (const o of k.theirs) {
      if (o.isGoalkeeper) continue;
      const distance = Math.hypot(o.x - p.x, o.z - p.z);
      if (!best || distance < best.distance) best = { distance, v: o.z * k.dir };
    }
    return best;
  }
}

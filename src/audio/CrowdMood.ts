import type { MatchSnapshot } from '../domain/models/MatchSnapshot';
import type { TeamSide } from '../domain/models/Types';
import { crowdTension, type SoundCue } from './SoundCues';

/** What the crowd is doing under the single reactions. */
export interface CrowdScene {
  /** How loud they are, 0–1. */
  readonly level: number;
  /** From chatting (0) to on the edge of their seats (1). */
  readonly heat: number;
}

export interface CrowdView {
  readonly halfLength: number;
  readonly ours: TeamSide | null;
  /** Seconds left in the half being played. */
  readonly secondsLeft: number;
  /** The user is taking or facing a penalty that has not been struck yet, and how far it is charged (0–1). */
  readonly penalty: { readonly charge: number } | null;
}

const MOOD = {
  /** How fast they warm up, calm down, and fall silent (per second). */
  rise: 2.6,
  fall: 0.6,
  hush: 4,
  /** The end of a close match. */
  closing: 40,
  /** "Clap clap, clap-clap-clap", twice (seconds). */
  rhythm: [0, 0.46, 0.92, 1.15, 1.38],
  bar: 2.3,
  /** They do not start another round sooner than this. */
  clapEvery: 20,
  /** Seconds between heartbeats, waiting and with the shot fully charged. */
  heart: 0.95,
  heartCharged: 0.55,
} as const;

const SET_PIECES: ReadonlySet<string> = new Set(['corner', 'freeKick', 'penalty']);

/**
 * The mood of the stand, from the state of the match: a hum at midfield, on its feet near a
 * goal, clapping its team on at a set piece or late in a close match, and dead silent
 * before a penalty, when all the user hears is a heartbeat.
 */
export class CrowdMood {
  private level = 0.3;
  private heat = 0;
  private time = 0;
  private lastClap = -99;
  private nextBeat = 0;
  private lastPhase = '';

  update(s: MatchSnapshot, v: CrowdView, dt: number, out: SoundCue[]): CrowdScene {
    this.time += dt;
    const tension = crowdTension(s, v.halfLength);
    const lead = Math.abs(s.score.home - s.score.away);
    const closing = s.half >= 2 && lead <= 1 && v.secondsLeft < MOOD.closing && s.phase !== 'fullTime';
    let level = 0.3 + 0.6 * tension + (closing ? 0.2 : 0);
    let heat = tension > 0.2 ? (tension - 0.2) * 1.15 + (closing ? 0.2 : 0) : 0;
    if (s.phase === 'goal') {
      level = 0.8;
      heat = 0.6;
    }
    if (v.penalty) {
      level = 0.06;
      heat = 0;
      if (this.time >= this.nextBeat) {
        out.push({ kind: 'heart', intensity: 0.55 + 0.45 * v.penalty.charge });
        this.nextBeat = this.time + MOOD.heart + (MOOD.heartCharged - MOOD.heart) * v.penalty.charge;
      }
    } else {
      this.nextBeat = this.time + 0.4;
      this.maybeClap(s, v, closing, out);
    }
    this.lastPhase = s.phase;
    const ease = (from: number, to: number): number => from + (to - from) * Math.min(1, dt * (to > from ? MOOD.rise : v.penalty ? MOOD.hush : MOOD.fall));
    this.level = ease(this.level, Math.min(1, level));
    this.heat = ease(this.heat, Math.min(1, heat));
    return { level: this.level, heat: this.heat };
  }

  reset(): void {
    this.level = 0.3;
    this.heat = 0;
    this.lastClap = -99;
    this.lastPhase = '';
  }

  private maybeClap(s: MatchSnapshot, v: CrowdView, closing: boolean, out: SoundCue[]): void {
    if (v.ours === null || this.time - this.lastClap < MOOD.clapEvery) return;
    const setPiece = s.phase !== this.lastPhase && SET_PIECES.has(s.phase) && s.restart.side === v.ours;
    const pushing = closing && s.phase === 'inPlay' && s.possession.teamInPossession === v.ours && s.possession.state !== 'shot';
    if (!setPiece && !pushing) return;
    this.lastClap = this.time;
    for (let bar = 0; bar < 2; bar++) for (const beat of MOOD.rhythm) out.push({ kind: 'clap', intensity: bar === 0 ? 0.6 : 0.85, delay: 0.25 + bar * MOOD.bar + beat });
  }
}

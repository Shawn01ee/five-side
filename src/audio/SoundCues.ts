import type { GameEventMap } from '../domain/events/GameEvents';
import type { MatchSnapshot } from '../domain/models/MatchSnapshot';
import type { PlayerId } from '../domain/models/Types';

/** A sound to play, independent of how it is synthesised. `intensity` is 0–1. */
export type SoundCue =
  | { readonly kind: 'shot'; readonly intensity: number }
  | { readonly kind: 'pass'; readonly intensity: number }
  | { readonly kind: 'lob'; readonly intensity: number }
  | { readonly kind: 'throw'; readonly intensity: number }
  | { readonly kind: 'touch'; readonly intensity: number }
  | { readonly kind: 'bounce'; readonly intensity: number }
  | { readonly kind: 'post'; readonly intensity: number }
  | { readonly kind: 'net'; readonly intensity: number }
  | { readonly kind: 'catch'; readonly intensity: number }
  | { readonly kind: 'parry'; readonly intensity: number }
  | { readonly kind: 'tackle'; readonly intensity: number }
  | { readonly kind: 'whistle'; readonly intensity: number; readonly blasts: readonly number[] }
  | { readonly kind: 'roar'; readonly intensity: number }
  | { readonly kind: 'ooh'; readonly intensity: number }
  /** Menus of the rogue run: a reel clicking past, a card laid down, coins, a lucky draw. */
  | { readonly kind: 'tick' | 'card' | 'coin' | 'lucky'; readonly intensity: number };

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

type CueEvent = {
  [K in keyof GameEventMap]: { readonly name: K; readonly payload: GameEventMap[K] };
}[keyof GameEventMap];

/**
 * Match event → sounds. Pure, so it is unit-tested; the audio engine only synthesises.
 * Whistles follow futsal refereeing: one blast to start or after a goal, two long ones at
 * half time, three at full time. Kick-ins get no whistle.
 */
export const cuesForEvent = (event: CueEvent): SoundCue[] => {
  switch (event.name) {
    case 'BallKicked': {
      const { kind, speed } = event.payload;
      if (kind === 'shot') return [{ kind: 'shot', intensity: clamp01((speed - 12) / 17) }];
      if (kind === 'chip' || kind === 'lofted') return [{ kind: 'lob', intensity: clamp01(speed / 20) }];
      if (kind === 'throw') return [{ kind: 'throw', intensity: clamp01(speed / 14) }];
      return [{ kind: 'pass', intensity: clamp01(speed / 18) }];
    }
    case 'BallHitPost':
      return [
        { kind: 'post', intensity: clamp01(event.payload.speed / 22) },
        { kind: 'ooh', intensity: 0.8 },
      ];
    case 'NetImpact':
      return event.payload.speed > 1.5 ? [{ kind: 'net', intensity: clamp01(event.payload.speed / 20) }] : [];
    case 'ShotSaved': {
      const intensity = clamp01(event.payload.speed / 25);
      return [{ kind: event.payload.caught ? 'catch' : 'parry', intensity }, { kind: 'ooh', intensity: event.payload.diving ? 0.7 : 0.4 }];
    }
    case 'TackleWon':
      return [{ kind: 'tackle', intensity: event.payload.slide ? 0.9 : 0.6 }];
    case 'FoulCalled':
      return [{ kind: 'whistle', intensity: 0.86, blasts: [0.3] }];
    case 'CardShown':
      return [{ kind: 'whistle', intensity: 0.9, blasts: [0.25, 0.25] }];
    case 'GoalScored':
      return [
        { kind: 'whistle', intensity: 0.9, blasts: [0.35] },
        { kind: 'roar', intensity: 1 },
      ];
    case 'KickOffTaken':
      return [{ kind: 'whistle', intensity: 0.75, blasts: [0.3] }];
    case 'HalfTimeReached':
    case 'ExtraTimeReached':
      return [{ kind: 'whistle', intensity: 1, blasts: [0.55, 0.55] }];
    case 'MatchFinished':
      return [{ kind: 'whistle', intensity: 1, blasts: [0.35, 0.35, 0.9] }];
    default:
      return [];
  }
};

/**
 * Sounds the simulation does not announce as events, read from consecutive snapshots:
 * the ball bouncing, and the ball carrier's dribble touches.
 */
export class SnapshotSoundTracker {
  private lastVy = 0;
  private lastOwner: PlayerId | null = null;
  private lastSinceTouch = 99;
  private initialised = false;

  update(s: MatchSnapshot, out: SoundCue[]): void {
    const ball = s.ball;
    if (this.initialised) {
      // A bounce: falling fast, now going up (or stopped) at ground level.
      if (this.lastVy < -1.6 && ball.vy >= 0 && ball.y < 0.3) out.push({ kind: 'bounce', intensity: clamp01(-this.lastVy / 9) });
      const owner = s.possession.state === 'controlled' ? s.possession.ownerId : null;
      const p = owner !== null ? s.players[owner] : undefined;
      if (p && owner === this.lastOwner && p.sinceTouch < this.lastSinceTouch - 0.05) {
        out.push({ kind: 'touch', intensity: clamp01(0.35 + p.speed / 14) });
      }
      this.lastOwner = owner;
      this.lastSinceTouch = p ? p.sinceTouch : 99;
    }
    this.lastVy = ball.vy;
    this.initialised = true;
  }

  reset(): void {
    this.initialised = false;
    this.lastOwner = null;
    this.lastSinceTouch = 99;
  }
}

/** How tense the crowd is (0–1): the ball near a goal, more so with a shot on. */
export const crowdTension = (s: MatchSnapshot, halfLength: number): number => {
  if (s.phase !== 'inPlay') return 0.15;
  const nearGoal = clamp01((Math.abs(s.ball.x) - halfLength * 0.45) / (halfLength * 0.5));
  return clamp01(0.2 + nearGoal * 0.6 + (s.possession.state === 'shot' ? 0.3 : 0));
};

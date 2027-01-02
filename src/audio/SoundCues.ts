import type { GameEventMap, Technique } from '../domain/events/GameEvents';
import type { MatchSnapshot, PlayerSnapshot } from '../domain/models/MatchSnapshot';
import type { PlayerId, TeamSide } from '../domain/models/Types';

interface CueBase {
  /** 0–1. */
  readonly intensity: number;
  /** Where on the pitch it happens (none: everywhere, like the crowd or a menu). */
  readonly at?: { readonly x: number; readonly z: number };
  /** Seconds from now. */
  readonly delay?: number;
  /** A step: which foot (0 left, 1 right). */
  readonly foot?: 0 | 1;
}

/** A sound to play, independent of how it is synthesised. */
export type SoundCue =
  | (CueBase & {
      readonly kind:
        // The ball.
        | 'shot'
        | 'pass'
        | 'lob'
        | 'throw'
        | 'head'
        | 'touch'
        | 'trap'
        | 'block'
        | 'bounce'
        | 'post'
        | 'net'
        | 'catch'
        | 'parry'
        // The players.
        | 'tackle'
        | 'slide'
        | 'step'
        | 'cut'
        | 'fall'
        // The crowd.
        | 'roar'
        | 'ooh'
        | 'groan'
        | 'applause'
        | 'clap'
        // A penalty: your own heart.
        | 'heart'
        // Menus: moving, choosing, going back; a reel clicking past, a card laid down, coins, a lucky draw.
        | 'move'
        | 'select'
        | 'back'
        | 'tick'
        | 'card'
        | 'coin'
        | 'lucky';
    })
  | (CueBase & { readonly kind: 'whistle'; readonly blasts: readonly number[] });

export type SoundKind = SoundCue['kind'];

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

type CueEvent = {
  [K in keyof GameEventMap]: { readonly name: K; readonly payload: GameEventMap[K] };
}[keyof GameEventMap];

/** Whose crowd it is: they cheer for the user's team, and for good football when nobody is playing. */
export interface Loyalty {
  readonly ours: TeamSide | null;
  readonly sideOf: (playerId: PlayerId) => TeamSide | null;
}
const NEUTRAL: Loyalty = { ours: null, sideOf: () => null };

/** Tricks a crowd gets off its seat for. */
const SHOWY: ReadonlySet<Technique> = new Set<Technique>(['nutmeg', 'rainbow', 'sombrero', 'roulette', 'elastico', 'rabona', 'overhead', 'sideVolley']);

/**
 * Match event → sounds. Pure, so it is unit-tested; the audio engine only synthesises.
 * Whistles follow futsal refereeing: one blast to start or after a goal, two long ones at
 * half time, three at full time. Kick-ins get no whistle. The crowd is on the user's side:
 * a goal for them is a roar, a goal against them a groan with a few away fans behind it.
 */
export const cuesForEvent = (event: CueEvent, who: Loyalty = NEUTRAL): SoundCue[] => {
  const { ours } = who;
  switch (event.name) {
    case 'BallKicked': {
      const { kind, speed, aerial } = event.payload;
      if (aerial === 'header') return [{ kind: 'head', intensity: clamp01(speed / 18) }];
      if (kind === 'shot') return [{ kind: 'shot', intensity: clamp01((speed - 12) / 17 + (aerial ? 0.15 : 0)) }];
      if (kind === 'chip' || kind === 'lofted') return [{ kind: 'lob', intensity: clamp01(speed / 20) }];
      if (kind === 'throw') return [{ kind: 'throw', intensity: clamp01(speed / 14) }];
      return [{ kind: 'pass', intensity: clamp01(speed / 18) }];
    }
    case 'BallDeflected':
      return event.payload.speed > 5 ? [{ kind: 'block', intensity: clamp01(event.payload.speed / 22) }] : [];
    case 'BallHitPost':
      return [
        { kind: 'post', intensity: clamp01(event.payload.speed / 22) },
        { kind: 'ooh', intensity: 0.9, delay: 0.08 },
      ];
    case 'NetImpact':
      return event.payload.speed > 1.5 ? [{ kind: 'net', intensity: clamp01(event.payload.speed / 20) }] : [];
    case 'ShotSaved': {
      const { caught, speed, diving, goalkeeperId } = event.payload;
      const hands: SoundCue = { kind: caught ? 'catch' : 'parry', intensity: clamp01(speed / 25) };
      const mine = ours !== null && who.sideOf(goalkeeperId) === ours;
      if (mine) return [hands, { kind: 'applause', intensity: diving ? 0.9 : 0.5, delay: 0.15 }];
      return [hands, { kind: 'ooh', intensity: diving ? 0.75 : 0.45, delay: 0.05 }];
    }
    case 'TackleWon': {
      const { slide, tacklerId } = event.payload;
      const out: SoundCue[] = [{ kind: 'tackle', intensity: slide ? 0.9 : 0.6 }];
      if (slide && ours !== null && who.sideOf(tacklerId) === ours) out.push({ kind: 'applause', intensity: 0.35, delay: 0.2 });
      return out;
    }
    case 'TechniqueUsed':
      if (!SHOWY.has(event.payload.technique) || (ours !== null && who.sideOf(event.payload.playerId) !== ours)) return [];
      return [{ kind: 'ooh', intensity: 0.45, delay: 0.15 }];
    case 'FoulCalled': {
      const penalty = event.payload.restart === 'penalty';
      const out: SoundCue[] = [{ kind: 'whistle', intensity: penalty ? 1 : 0.86, blasts: [penalty ? 0.6 : 0.26] }];
      const against = ours !== null && who.sideOf(event.payload.tacklerId) === ours;
      if (penalty && ours !== null) out.push(against ? { kind: 'groan', intensity: 0.9, delay: 0.35 } : { kind: 'roar', intensity: 0.4, delay: 0.35 });
      else if (ours !== null && !against) out.push({ kind: 'groan', intensity: 0.4, delay: 0.2 });
      return out;
    }
    case 'CardShown': {
      // The whistle was for the foul; the card itself is a flick of the wrist, and the crowd has its say.
      const out: SoundCue[] = [{ kind: 'card', intensity: 0.9, delay: 0.55 }];
      if (ours !== null) out.push(event.payload.side === ours ? { kind: 'groan', intensity: 0.7, delay: 0.7 } : { kind: 'applause', intensity: 0.5, delay: 0.7 });
      return out;
    }
    case 'GoalScored': {
      const whistle: SoundCue = { kind: 'whistle', intensity: 0.9, blasts: [0.35], delay: 0.45 };
      if (ours !== null && event.payload.scoringSide !== ours) return [{ kind: 'groan', intensity: 1 }, { kind: 'roar', intensity: 0.22, delay: 0.2 }, whistle];
      return [{ kind: 'roar', intensity: 1 }, whistle, { kind: 'applause', intensity: 0.8, delay: 2.4 }];
    }
    case 'KickOffTaken':
      return [{ kind: 'whistle', intensity: 0.75, blasts: [0.3] }];
    case 'HalfTimeReached':
    case 'ExtraTimeReached':
      return [
        { kind: 'whistle', intensity: 1, blasts: [0.55, 0.55] },
        { kind: 'applause', intensity: 0.6, delay: 1.2 },
      ];
    case 'MatchFinished': {
      const { score } = event.payload;
      const lead = ours === null ? 0 : ours === 'home' ? score.home - score.away : score.away - score.home;
      const whistle: SoundCue = { kind: 'whistle', intensity: 1, blasts: [0.35, 0.35, 0.9] };
      if (lead > 0) return [whistle, { kind: 'roar', intensity: 0.85, delay: 1.7 }, { kind: 'applause', intensity: 0.9, delay: 3.6 }];
      if (lead < 0) return [whistle, { kind: 'groan', intensity: 0.7, delay: 1.7 }, { kind: 'applause', intensity: 0.3, delay: 3 }];
      return [whistle, { kind: 'applause', intensity: 0.7, delay: 1.8 }];
    }
    default:
      return [];
  }
};

/**
 * Sounds the simulation does not announce as events, read from consecutive snapshots:
 * the ball bouncing, being brought down, and the ball carrier's dribble touches.
 */
export class SnapshotSoundTracker {
  private lastVy = 0;
  private lastPace = 0;
  private lastOwner: PlayerId | null = null;
  private lastSinceTouch = 99;
  private initialised = false;

  update(s: MatchSnapshot, out: SoundCue[]): void {
    const { ball } = s;
    const owner = s.possession.state === 'controlled' || s.possession.state === 'gkHeld' ? s.possession.ownerId : null;
    const p = owner !== null ? s.players[owner] : undefined;
    if (this.initialised) {
      const at = { x: ball.x, z: ball.z };
      // A bounce: falling fast, now going up (or stopped) at ground level.
      if (this.lastVy < -1.6 && ball.vy >= 0 && ball.y < 0.3) out.push({ kind: 'bounce', intensity: clamp01(-this.lastVy / 9), at });
      if (p && owner === this.lastOwner && s.possession.state === 'controlled' && p.sinceTouch < this.lastSinceTouch - 0.05) {
        out.push({ kind: 'touch', intensity: clamp01(0.35 + p.speed / 14), at });
      }
      // Somebody has just brought it under control: the harder it came, the louder.
      if (p && this.lastOwner === null && this.lastPace > 3.5) out.push({ kind: 'trap', intensity: clamp01(this.lastPace / 18), at });
    }
    this.lastOwner = owner;
    this.lastSinceTouch = p ? p.sinceTouch : 99;
    this.lastVy = ball.vy;
    this.lastPace = Math.hypot(ball.vx, ball.vy, ball.vz);
    this.initialised = true;
  }

  reset(): void {
    this.initialised = false;
    this.lastOwner = null;
    this.lastSinceTouch = 99;
    this.lastPace = 0;
  }
}

const FEET = {
  /** Below this he is walking: no sound. */
  minSpeed: 1.6,
  /** How far from the ball a player is still heard (m, at half loudness). */
  earshot: 3.5,
  /** Quieter than this is not worth a sound. */
  floor: 0.32,
  /** A change of velocity this sharp (m/s²) is a boot digging in. */
  cut: 26,
  cutSpeed: 2.4,
  cutEvery: 0.45,
} as const;

interface Runner {
  x: number;
  z: number;
  vx: number;
  vz: number;
  action: PlayerSnapshot['action'];
  phase: PlayerSnapshot['actionPhase'];
  lastCut: number;
}

/** The foot a player put down in this frame (0 left, 1 right), if he did. */
export type Landing = 0 | 1 | null;

/**
 * Boots on the turf: a step the moment the drawn foot comes down, a scuff when he turns sharply, the
 * long scrape of a slide, and a keeper's body landing. Steps are heard from the player the user
 * controls and, further off, from one more: whoever is nearest to the ball. Ten men are a clatter.
 */
export class FootSounds {
  private readonly runners: Runner[] = [];
  private lastTime = -1;

  update(s: MatchSnapshot, landed: readonly Landing[], out: SoundCue[]): void {
    const dt = s.time - this.lastTime;
    const fresh = this.runners.length !== s.players.length || dt < 0 || dt > 0.25;
    if (dt === 0 && !fresh) return;
    this.lastTime = s.time;
    if (fresh) {
      this.runners.length = 0;
      for (const p of s.players) this.runners.push({ x: p.x, z: p.z, vx: p.vx, vz: p.vz, action: p.action, phase: p.actionPhase, lastCut: -9 });
      return;
    }
    const other = this.nearestToBall(s);
    for (let i = 0; i < s.players.length; i++) {
      const p = s.players[i]!;
      const r = this.runners[i]!;
      const moved = Math.hypot(p.x - r.x, p.z - r.z);
      const pull = Math.hypot(p.vx - r.vx, p.vz - r.vz) / dt;
      const ears = 1 / (1 + ((p.x - s.ball.x) ** 2 + (p.z - s.ball.z) ** 2) / FEET.earshot ** 2);
      const loud = p.id === s.controlledPlayerId ? 1 : 0.65 * ears;
      const at = { x: p.x, z: p.z };
      if (!p.sentOff && moved < 0.6) {
        if (p.action === 'slide' && r.action !== 'slide') out.push({ kind: 'slide', intensity: clamp01(0.3 + 0.7 * loud), at });
        if (p.action === 'dive' && p.actionPhase === 'recover' && r.phase !== 'recover') out.push({ kind: 'fall', intensity: clamp01(0.35 + 0.65 * loud), at });
        // A man who is only knocked off his stride scrapes his boots; he does not hit the ground.
        if (p.action === 'stumble' && r.action !== 'stumble') out.push({ kind: 'cut', intensity: clamp01(0.25 + 0.45 * loud), at });
        const running = p.speed > FEET.minSpeed && p.action !== 'slide' && p.action !== 'dive' && p.action !== 'stumble';
        if (running) {
          if (pull > FEET.cut && p.speed > FEET.cutSpeed && loud > 0.3 && s.time - r.lastCut > FEET.cutEvery) {
            out.push({ kind: 'cut', intensity: clamp01(loud * (0.4 + pull / 90)), at });
            r.lastCut = s.time;
          }
          const foot = landed[i] ?? null;
          if (foot !== null && (p.id === s.controlledPlayerId || i === other)) {
            const intensity = clamp01(loud * (0.3 + p.speed / 10));
            if (intensity > FEET.floor) out.push({ kind: 'step', intensity, at, foot });
          }
        }
      }
      r.x = p.x;
      r.z = p.z;
      r.vx = p.vx;
      r.vz = p.vz;
      r.action = p.action;
      r.phase = p.actionPhase;
    }
  }

  /** Whoever else is nearest to the ball (-1: nobody is). */
  private nearestToBall(s: MatchSnapshot): number {
    let best = -1;
    let least = Infinity;
    s.players.forEach((p, i) => {
      const d = Math.hypot(p.x - s.ball.x, p.z - s.ball.z);
      if (p.id === s.controlledPlayerId || p.sentOff || d >= least) return;
      best = i;
      least = d;
    });
    return best;
  }

  reset(): void {
    this.runners.length = 0;
    this.lastTime = -1;
  }
}

/** How tense the crowd is (0–1): the ball near a goal, more so with a shot on. */
export const crowdTension = (s: MatchSnapshot, halfLength: number): number => {
  if (s.phase !== 'inPlay') return 0.15;
  const nearGoal = clamp01((Math.abs(s.ball.x) - halfLength * 0.45) / (halfLength * 0.5));
  return clamp01(0.2 + nearGoal * 0.6 + (s.possession.state === 'shot' ? 0.3 : 0));
};

import type { Player } from '../domain/entities/Player';
import { SeededRandom } from '../domain/math/SeededRandom';
import type { MatchSnapshot, PlayerSnapshot } from '../domain/models/MatchSnapshot';
import type { Mark } from '../domain/models/TrainingMark';
import type { PlayerRole, TeamSide } from '../domain/models/Types';
import { tr } from '../i18n/Language';
import type { MatchRuntime } from './MatchFactory';
import { IdleController } from './Tutorial';

/**
 * The training ground: short games on a live pitch with only the players a drill needs.
 * Every drill counts one number, and the number earns a medal.
 */
export type DrillId = 'shooting' | 'penalty' | 'solo' | 'rondo' | 'defending' | 'slalom' | 'free';
export type Medal = 'bronze' | 'silver' | 'gold';

export type Tone = 'miss' | 'good' | 'great';

/** What the panel shows. One object, rewritten every step. */
export interface TrainingState {
  readonly id: DrillId;
  score: number;
  /** Seconds left in a drill against the clock, or in this attempt. Null: no clock. */
  left: number | null;
  /** This attempt and how many there are (0: the drill runs against the clock). */
  round: number;
  readonly rounds: number;
  /** Passes in a row (the passing drill). */
  streak: number;
  /** The last thing that happened; `id` rises with every new one. */
  flash: { readonly id: number; readonly text: string; readonly tone: Tone } | null;
  marks: readonly Mark[];
  /** Defenders on the pitch (free practice). */
  foes: number;
  done: boolean;
}

interface Log {
  goal: TeamSide | null;
  saved: boolean;
  /** Seconds since the first save (a parried ball may still go in). */
  sinceSave: number;
  tricks: number;
  shots: number;
  passes: number;
  foul: TeamSide | null;
  out: boolean;
}

interface Scene {
  readonly me: Player;
  readonly mates: readonly Player[];
  readonly foes: readonly Player[];
  readonly L: number;
  readonly W: number;
  readonly round: number;
  readonly rng: SeededRandom;
  /** Kept for the whole drill. */
  readonly memory: Memory;
  put(p: Player | undefined, x: number, z: number, facing?: number): void;
  /** Puts the ball at his feet. */
  give(p: Player): void;
  /** A penalty to this side. */
  penalty(side: TeamSide): void;
}

interface Memory {
  gates: { x: number; z: number; angle: number }[];
  zone: { z: number; y: number } | null;
  /** Where the ball last crossed the opponents' goal line. */
  cross: { z: number; y: number } | null;
}

interface Tick {
  readonly s: MatchSnapshot;
  readonly me: PlayerSnapshot;
  readonly log: Readonly<Log>;
  readonly memory: Memory;
  readonly time: number;
  readonly L: number;
  readonly W: number;
  readonly rng: SeededRandom;
  readonly state: TrainingState;
}

interface Verdict {
  readonly text: string;
  readonly tone: Tone;
  readonly points?: number;
  /** The attempt is over: set up the next one. */
  readonly over: boolean;
}

export interface Drill {
  readonly id: DrillId;
  readonly name: string;
  /** What to do, in a few words. */
  readonly text: string;
  /** Scores for bronze, silver and gold. */
  readonly medals: readonly [number, number, number] | null;
  readonly unit: string;
  /** Against the clock (seconds), or a number of attempts of so many seconds. */
  readonly clock?: number;
  readonly rounds?: number;
  readonly roundSeconds?: number;
  readonly cast: { readonly me: PlayerRole; readonly mates: readonly PlayerRole[]; readonly foes: readonly PlayerRole[]; readonly keeper: boolean; readonly theirKeeper: boolean };
  stage(s: Scene): void;
  judge(t: Tick): Verdict | null;
}

const TRICKS: ReadonlySet<string> = new Set(['stepOver', 'dragBack', 'sideStep', 'burst', 'fakeShot', 'elastico', 'roulette', 'bodyFeint', 'rainbow', 'sombrero', 'nutmeg']);
const LATE = tr('시간 초과', 'Too late');

/** The lit part of the goal: a corner, this wide and high (metres; the goal is 3 x 2). */
const ZONE = { width: 1, height: 0.9 } as const;
/** Half the width of a gate. */
const GATE = 1.1;

/** Shooting spots: metres from the goal line, and across. */
const SPOTS: ReadonlyArray<readonly [number, number]> = [[8, 0], [9, 3], [9, -3], [7, 5], [7, -5], [10.5, 0], [10, 4.5], [10, -4.5], [12, 2], [12, -2]];

const nextGate = (from: { x: number; z: number }, L: number, W: number, rng: SeededRandom): { x: number; z: number; angle: number } => {
  for (let i = 0; i < 40; i++) {
    const a = rng.next() * Math.PI * 2;
    const d = 5.5 + rng.next() * 3.5;
    const x = from.x + Math.cos(a) * d;
    const z = from.z + Math.sin(a) * d;
    if (Math.abs(x) < L - 3 && Math.abs(z) < W - 2) return { x, z, angle: a };
  }
  return { x: -from.x * 0.5, z: -from.z * 0.5, angle: 0 };
};

const lostTo = (t: Tick): boolean => t.s.possession.ownerSide === 'away' && (t.s.possession.state === 'controlled' || t.s.possession.state === 'gkHeld');

export const Drills: readonly Drill[] = [
  {
    id: 'shooting',
    name: tr('슛', 'Shooting'),
    text: tr('빛나는 칸을 맞히면 3점', 'Hit the lit corner for 3'),
    medals: [6, 10, 15],
    unit: tr('점', 'pts'),
    rounds: 10,
    roundSeconds: 7,
    cast: { me: 'PIV', mates: [], foes: [], keeper: false, theirKeeper: true },
    stage(s) {
      const [back, z] = SPOTS[(s.round - 1) % SPOTS.length]!;
      s.put(s.me, s.L - back, z, Math.atan2(-z, back));
      s.give(s.me);
      s.memory.zone = { z: s.rng.next() < 0.5 ? -1 : 1, y: s.rng.next() < 0.6 ? ZONE.height / 2 + 0.05 : 2 - ZONE.height / 2 - 0.05 };
    },
    judge({ log, memory, time, s }) {
      if (log.goal === 'home') {
        const { zone, cross } = memory;
        const hit = zone && cross && Math.abs(cross.z - zone.z) <= ZONE.width / 2 + 0.06 && Math.abs(cross.y - zone.y) <= ZONE.height / 2 + 0.06;
        return hit ? { text: tr('구석! +3', 'Corner! +3'), tone: 'great', points: 3, over: true } : { text: '+1', tone: 'good', points: 1, over: true };
      }
      if (s.possession.state === 'gkHeld') return { text: tr('선방', 'Saved'), tone: 'miss', over: true };
      if (log.out) return { text: log.saved ? tr('선방', 'Saved') : tr('빗나감', 'Wide'), tone: 'miss', over: true };
      return time > 7 ? { text: LATE, tone: 'miss', over: true } : null;
    },
  },
  {
    id: 'penalty',
    name: tr('페널티', 'Penalties'),
    text: tr('다섯 번 차고, 다섯 번 막기', 'Take five, face five'),
    medals: [5, 7, 9],
    unit: tr('점', 'pts'),
    rounds: 10,
    roundSeconds: 12,
    cast: { me: 'PIV', mates: [], foes: ['PIV'], keeper: true, theirKeeper: true },
    stage(s) {
      // In turn, as in a shoot-out: the odd ones are yours to take.
      const mine = s.round % 2 === 1;
      s.put(s.me, mine ? 0 : 2, mine ? 0 : -6);
      s.put(s.foes[0], mine ? -2 : 0, mine ? 6 : 0, Math.PI);
      s.penalty(mine ? 'home' : 'away');
    },
    judge({ log, state, s, time }) {
      const mine = state.round % 2 === 1;
      const held = s.possession.state === 'gkHeld' || log.sinceSave > 0.5;
      if (mine) {
        if (log.goal === 'home') return { text: tr('골! +1', 'Goal! +1'), tone: 'great', points: 1, over: true };
        if (held) return { text: tr('막혔다', 'Saved'), tone: 'miss', over: true };
        if (log.out) return { text: log.saved ? tr('막혔다', 'Saved') : tr('빗나감', 'Wide'), tone: 'miss', over: true };
        return time > 12 ? { text: LATE, tone: 'miss', over: true } : null;
      }
      if (log.goal) return { text: tr('실점', 'He scored'), tone: 'miss', over: true };
      if (held || (log.out && log.saved)) return { text: tr('막았다! +1', 'Saved it! +1'), tone: 'great', points: 1, over: true };
      return log.out || time > 12 ? { text: tr('빗나감 +1', 'Wide +1'), tone: 'good', points: 1, over: true } : null;
    },
  },
  {
    id: 'solo',
    name: tr('1대1', 'One on one'),
    text: tr('제치고 골! 개인기로 넣으면 2점', 'Beat him and score. With a trick: 2'),
    medals: [3, 6, 9],
    unit: tr('점', 'pts'),
    rounds: 8,
    roundSeconds: 10,
    cast: { me: 'PIV', mates: [], foes: ['FIX'], keeper: false, theirKeeper: true },
    stage(s) {
      const z = [0, 4, -4, 2][(s.round - 1) % 4]!;
      s.put(s.me, s.L - 16, z);
      s.put(s.foes[0], s.L - 9.5, z * 0.6, Math.PI);
      s.give(s.me);
    },
    judge(t) {
      if (t.log.goal === 'home') return t.log.tricks > 0 ? { text: tr('개인기 골! +2', 'Trick goal! +2'), tone: 'great', points: 2, over: true } : { text: tr('골! +1', 'Goal! +1'), tone: 'good', points: 1, over: true };
      if (t.log.foul === 'away') return { text: tr('파울 얻음 +1', 'Foul won +1'), tone: 'good', points: 1, over: true };
      if (lostTo(t)) return { text: t.s.possession.state === 'gkHeld' ? tr('선방', 'Saved') : tr('뺏김', 'Lost it'), tone: 'miss', over: true };
      if (t.log.out || t.log.foul) return { text: tr('나갔어요', 'Out'), tone: 'miss', over: true };
      return t.time > 10 ? { text: LATE, tone: 'miss', over: true } : null;
    },
  },
  {
    id: 'rondo',
    name: tr('패스', 'Passing'),
    text: tr('둘을 피해 끊기지 않게 돌리기', 'Keep it away from the two of them'),
    medals: [4, 7, 11],
    unit: tr('연속', 'in a row'),
    clock: 60,
    cast: { me: 'FIX', mates: ['ALA_L', 'ALA_R', 'PIV'], foes: ['PIV', 'ALA_L'], keeper: false, theirKeeper: false },
    stage(s) {
      s.put(s.me, -5, 0);
      s.put(s.mates[0], 0, -6, Math.PI);
      s.put(s.mates[1], 0, 6, Math.PI);
      s.put(s.mates[2], 6, 0, Math.PI);
      s.put(s.foes[0], 1, -1.5, Math.PI);
      s.put(s.foes[1], 1, 1.5, Math.PI);
      s.give(s.me);
      // The run of passes starts again with every ball.
    },
    judge(t) {
      const { state } = t;
      if (t.log.passes > state.streak) {
        state.streak = t.log.passes;
        const best = state.streak > state.score;
        if (best) state.score = state.streak;
        return { text: String(state.streak), tone: best && state.streak >= 5 ? 'great' : 'good', over: false };
      }
      return lostTo(t) || t.log.out || t.log.foul === 'home' || t.log.goal ? { text: tr('끊김', 'Broken'), tone: 'miss', over: true } : null;
    },
  },
  {
    id: 'defending',
    name: tr('수비', 'Defending'),
    text: tr('뺏으면 2점, 실점만 막아도 1점', 'Win the ball for 2, keep him out for 1'),
    medals: [7, 10, 13],
    unit: tr('점', 'pts'),
    rounds: 8,
    roundSeconds: 11,
    cast: { me: 'FIX', mates: [], foes: ['PIV'], keeper: true, theirKeeper: false },
    stage(s) {
      const z = [0, -4, 4, 2, -2][(s.round - 1) % 5]!;
      s.put(s.foes[0], 0, z, Math.PI);
      s.put(s.me, -5, z * 0.8);
      s.give(s.foes[0]!);
    },
    judge(t) {
      const { state, ownerSide, ownerId } = t.s.possession;
      if (t.log.goal === 'away') return { text: tr('실점', 'He scored'), tone: 'miss', over: true };
      if (t.log.foul === 'home') return { text: tr('파울', 'Foul'), tone: 'miss', over: true };
      if (state === 'controlled' && ownerSide === 'home' && ownerId === t.me.id) return { text: tr('뺏었다! +2', 'Won it! +2'), tone: 'great', points: 2, over: true };
      if (state === 'gkHeld') return { text: tr('키퍼가 잡음 +1', 'Keeper has it +1'), tone: 'good', points: 1, over: true };
      return t.log.out || t.time > 11 ? { text: tr('막아냄 +1', 'Kept out +1'), tone: 'good', points: 1, over: true } : null;
    },
  },
  {
    id: 'slalom',
    name: tr('드리블', 'Dribbling'),
    text: tr('공을 몰고 빛나는 문 통과', 'Take the ball through the lit gate'),
    medals: [14, 19, 24],
    unit: tr('문', 'gates'),
    clock: 45,
    cast: { me: 'ALA_R', mates: [], foes: [], keeper: false, theirKeeper: false },
    stage(s) {
      const from = { x: -4, z: 0 };
      s.put(s.me, from.x, from.z);
      s.give(s.me);
      if (s.memory.gates.length === 0) {
        s.memory.gates.push({ x: 3, z: 0, angle: 0 });
        s.memory.gates.push(nextGate(s.memory.gates[0]!, s.L, s.W, s.rng));
      }
    },
    judge(t) {
      if (t.log.out) return { text: tr('다시!', 'Again!'), tone: 'miss', over: true };
      const gate = t.memory.gates[0]!;
      if (!t.me.hasBall || Math.hypot(t.me.x - gate.x, t.me.z - gate.z) > GATE) return null;
      t.memory.gates.shift();
      t.memory.gates.push(nextGate(t.memory.gates[0]!, t.L, t.W, t.rng));
      return { text: '+1', tone: 'good', points: 1, over: false };
    },
  },
  {
    id: 'free',
    name: tr('자유 연습', 'Free practice'),
    text: tr('마음껏 차 보기', 'Try whatever you like'),
    medals: null,
    unit: '',
    cast: { me: 'PIV', mates: ['ALA_L', 'ALA_R'], foes: ['FIX', 'ALA_L', 'ALA_R'], keeper: false, theirKeeper: true },
    stage(s) {
      s.put(s.me, 4, 0);
      s.put(s.mates[0], 8, -6);
      s.put(s.mates[1], 8, 6);
      s.foes.forEach((f, i) => s.put(f, s.L - 9 + (i > 0 ? 1.5 : 0), [0, -4, 4][i]!, Math.PI));
      s.give(s.me);
    },
    judge(t) {
      if (t.log.goal === 'home') return { text: tr('골!', 'Goal!'), tone: 'great', over: true };
      return t.log.out || t.log.goal || t.log.foul || t.s.possession.state === 'gkHeld' ? { text: tr('다시!', 'Again!'), tone: 'miss', over: true } : null;
    },
  },
];
export const drillById = (id: DrillId): Drill => Drills.find((d) => d.id === id)!;

export const medalFor = (id: DrillId, score: number): Medal | null => {
  const m = drillById(id).medals;
  return !m ? null : score >= m[2] ? 'gold' : score >= m[1] ? 'silver' : score >= m[0] ? 'bronze' : null;
};

/** Seconds the opponents wait after everybody has been put in place. */
const HEAD_START = 0.6;
/** Seconds between attempts, and after a goal. */
const PAUSE = { miss: 0.8, good: 1.1, great: 1.4 } as const;
/** A clock starts with the first move, or by itself after this long. */
const CLOCK_WAITS = 4;

/** Runs one drill on a live match. Call `afterStep` once after every simulation step. */
export class TrainingDirector {
  readonly state: TrainingState;
  readonly drill: Drill;
  private readonly idle = new IdleController();
  private readonly rng: SeededRandom;
  private readonly memory: Memory = { gates: [], zone: null, cross: null };
  private readonly off: Array<() => void> = [];
  private log: Log = TrainingDirector.fresh();
  private time = 0;
  private wait = 0;
  private started = false;
  private flashes = 0;
  private waiting = true;
  private ball = { x: 0, y: 0, z: 0 };

  constructor(private readonly runtime: MatchRuntime, id: DrillId, private readonly onFinish: (score: number) => void, seed = 1) {
    this.drill = drillById(id);
    this.rng = new SeededRandom(seed >>> 0);
    this.state = { id, score: 0, left: this.drill.clock ?? this.drill.roundSeconds ?? null, round: 1, rounds: this.drill.rounds ?? 0, streak: 0, flash: null, marks: [], foes: id === 'free' ? 1 : this.drill.cast.foes.length, done: false };
    const events = runtime.coordinator.events;
    const side = (playerId: number): TeamSide => runtime.world.player(playerId).side;
    this.off.push(
      events.on('GoalScored', (e) => (this.log.goal = e.scoringSide)),
      events.on('ShotSaved', () => (this.log.saved = true)),
      events.on('PassCompleted', (e) => side(e.fromId) === 'home' && this.log.passes++),
      events.on('FoulCalled', (e) => (this.log.foul = side(e.tacklerId))),
      events.on('BallKicked', (e) => e.kind === 'shot' && this.log.shots++),
      events.on('TechniqueUsed', (e) => side(e.playerId) === 'home' && TRICKS.has(e.technique) && this.log.tricks++),
    );
    this.stage();
  }

  private static fresh(): Log {
    return { goal: null, saved: false, sinceSave: 0, tricks: 0, shots: 0, passes: 0, foul: null, out: false };
  }

  dispose(): void {
    for (const f of this.off) f();
    this.off.length = 0;
  }

  /** Free practice: everybody back in place, with this many defenders. */
  again(foes = this.state.foes): void {
    if (this.drill.id !== 'free' || this.state.done) return;
    this.state.foes = Math.max(0, Math.min(this.drill.cast.foes.length, foes));
    this.wait = 0;
    this.stage();
  }

  afterStep(dt: number): void {
    const { state, drill } = this;
    if (state.done) return;
    const { coordinator, world, pitch } = this.runtime;
    const s = coordinator.snapshot;
    this.time += dt;

    if (this.waiting) {
      if (this.time < HEAD_START) for (const p of world.players) if (p.side === 'away' && !p.sentOff) p.assignController(this.idle);
      if (this.time >= HEAD_START) {
        this.waiting = false;
        for (const p of world.players) if (p.side === 'away' && !p.sentOff) p.restoreDefaultController();
      }
    }

    const L = pitch.halfLength;
    if (this.ball.x < L && s.ball.x >= L && Math.abs(s.ball.z) < pitch.goalHalfWidth + 0.3) {
      const k = (L - this.ball.x) / (s.ball.x - this.ball.x);
      this.memory.cross = { z: this.ball.z + (s.ball.z - this.ball.z) * k, y: this.ball.y + (s.ball.y - this.ball.y) * k };
    }
    this.ball = { x: s.ball.x, y: s.ball.y, z: s.ball.z };

    const me = s.controlledPlayerId !== null ? s.players[s.controlledPlayerId] : undefined;
    if (!me) return;
    // The clock is running even between two balls; it starts when the player does.
    if (drill.clock && state.left !== null) {
      this.started ||= me.speed > 0.6 || this.log.passes > 0 || this.time > CLOCK_WAITS;
      if (this.started) state.left = Math.max(0, state.left - dt);
    } else if (drill.roundSeconds && this.wait <= 0) state.left = Math.max(0, drill.roundSeconds - this.time);

    if (this.wait > 0) {
      this.wait -= dt;
      if (this.wait > 0) return;
      if (state.rounds > 0) {
        if (state.round >= state.rounds) return this.finish();
        state.round++;
      }
      if (state.left === 0 && drill.clock) return this.finish();
      return this.stage();
    }

    const { phase } = coordinator.match;
    if (phase !== 'inPlay' && phase !== 'goal' && phase !== 'penalty') this.log.out = true;
    if (this.log.saved) this.log.sinceSave += dt;
    const verdict = drill.judge({ s, me, log: this.log, memory: this.memory, time: this.time, L, W: pitch.halfWidth, rng: this.rng, state });
    if (verdict) {
      state.score += verdict.points ?? 0;
      state.flash = { id: ++this.flashes, text: verdict.text, tone: verdict.tone };
      if (verdict.over) {
        this.wait = PAUSE[verdict.tone];
        if (drill.id === 'rondo') state.streak = 0;
      }
      this.mark();
    }
    if (drill.clock && state.left === 0) this.finish();
  }

  // ---------------------------------------------------------------------------

  private finish(): void {
    this.state.done = true;
    this.state.marks = [];
    this.onFinish(this.state.score);
  }

  /** Everybody the drill needs in place, the others off the pitch, and the ball live. */
  private stage(): void {
    const { coordinator, world, pitch } = this.runtime;
    const { cast } = this.drill;
    const role = (side: TeamSide, r: PlayerRole): Player => world.team(side).getPlayers().find((p) => p.identity.role === r)!;
    const me = role('home', cast.me);
    const mates = cast.mates.map((r) => role('home', r));
    const foes = cast.foes.slice(0, this.state.foes).map((r) => role('away', r));
    const L = pitch.halfLength;
    const W = pitch.halfWidth;
    const on = [me, ...mates, ...foes];
    if (cast.keeper) on.push(role('home', 'GK'));
    if (cast.theirKeeper) on.push(role('away', 'GK'));
    coordinator.stageCast(new Set(on.map((p) => p.id)), me.id);
    for (const p of on) p.refillStamina();
    if (cast.keeper) role('home', 'GK').placeAt(-L + 1, 0, 0);
    if (cast.theirKeeper) role('away', 'GK').placeAt(L - 1, 0, Math.PI);
    this.drill.stage({
      me, mates, foes, L, W, round: this.state.round, rng: this.rng, memory: this.memory,
      put: (p, x, z, facing = 0) => p?.placeAt(x, z, facing),
      give: (p) => coordinator.stageBall(p.position.x + (p.side === 'home' ? 0.4 : -0.4), p.position.z, p.id),
      penalty: (side) => coordinator.stagePenalty(side),
    });
    this.log = TrainingDirector.fresh();
    this.memory.cross = null;
    this.time = 0;
    this.waiting = true;
    this.ball = { x: world.ball.position.x, y: world.ball.position.y, z: world.ball.position.z };
    this.mark();
  }

  private mark(): void {
    const { gates, zone } = this.memory;
    const id = this.drill.id;
    this.state.marks =
      id === 'slalom' ? gates.slice(0, 2).map((g, i): Mark => ({ kind: 'gate', x: g.x, z: g.z, angle: g.angle, lit: i === 0 }))
      : id === 'shooting' && zone && this.wait <= 0 ? [{ kind: 'zone', z: zone.z, y: zone.y, width: ZONE.width, height: ZONE.height }]
      : [];
  }
}

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

export interface TrainingRecords {
  readonly version: 1;
  readonly best: Readonly<Partial<Record<DrillId, number>>>;
}
export const NO_TRAINING: TrainingRecords = { version: 1, best: {} };

export const addTraining = (r: TrainingRecords, id: DrillId, score: number): TrainingRecords =>
  score > (r.best[id] ?? 0) ? { ...r, best: { ...r.best, [id]: score } } : r;

export const readTraining = (raw: unknown): TrainingRecords => {
  if (typeof raw !== 'object' || raw === null || (raw as { version?: unknown }).version !== 1) return NO_TRAINING;
  const from = (raw as { best?: unknown }).best;
  const best: Partial<Record<DrillId, number>> = {};
  if (typeof from === 'object' && from !== null) {
    for (const d of Drills) {
      const v = (from as Record<string, unknown>)[d.id];
      if (d.medals && typeof v === 'number' && Number.isInteger(v) && v > 0) best[d.id] = Math.min(v, 999);
    }
  }
  return { version: 1, best };
};

/** How many medals of each kind have been won. */
export const medalCount = (r: TrainingRecords): Readonly<Record<Medal, number>> => {
  const out = { bronze: 0, silver: 0, gold: 0 };
  for (const d of Drills) {
    const m = medalFor(d.id, r.best[d.id] ?? 0);
    if (m) out[m]++;
  }
  return out;
};

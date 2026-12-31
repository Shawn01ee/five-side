import { DefaultAwayTeam, DefaultHomeTeam } from '../../application/DefaultRosters';
import { createMatch, type MatchRuntime } from '../../application/MatchFactory';
import { PhysicsConfig } from '../../config/PhysicsConfig';
import type { ControlAction, IHumanInput, IScreenDirectionMapper } from '../../domain/interfaces/IHumanInput';
import type { Player } from '../../domain/entities/Player';
import { GameplayConfig } from '../../config/GameplayConfig';
import { Vec3, type Vec2 } from '../../domain/math/Vec';
import { copyMatchSnapshot, createMatchSnapshot, type MatchSnapshot, type MatchSnapshotState } from '../../domain/models/MatchSnapshot';

const DT = PhysicsConfig.fixedTimeStep;

/** Deterministic key presses for the lab (edges last one step). */
class ScriptInput implements IHumanInput {
  private readonly held = new Set<ControlAction>();
  private readonly pressed = new Set<ControlAction>();
  private readonly released = new Set<ControlAction>();
  hold(keys: readonly ControlAction[]): void {
    for (const k of keys) if (!this.held.has(k)) (this.held.add(k), this.pressed.add(k));
  }
  release(keys: readonly ControlAction[]): void {
    for (const k of keys) if (this.held.delete(k)) this.released.add(k);
  }
  endStep(): void {
    this.pressed.clear();
    this.released.clear();
  }
  isHeld(a: ControlAction): boolean {
    return this.held.has(a);
  }
  wasPressed(a: ControlAction): boolean {
    return this.pressed.has(a);
  }
  wasReleased(a: ControlAction): boolean {
    return this.released.has(a);
  }
}

const mapper: IScreenDirectionMapper = { toPitch: (sx: number, sy: number, out: Vec2): Vec2 => out.set(sx, -sy) };

export interface Recording {
  readonly frames: readonly MatchSnapshot[];
  readonly subjectId: number;
  /** Frame index of the reference moment (ball contact, or the start of the action). */
  readonly reference: number;
}

type Step = readonly [time: number, kind: 'hold' | 'release', keys: readonly ControlAction[]];

export interface Scenario {
  readonly id: string;
  readonly label: string;
  readonly group: 'locomotion' | 'kicks' | 'skills' | 'tricks' | 'defending' | 'keeper';
  /** Seconds relative to the reference moment at which the sheet freezes the figure. */
  readonly instants: readonly number[];
  /** What τ is measured from. */
  readonly referenceLabel: string;
  /** Seen from in front of him instead of from the side (dives). */
  readonly front?: boolean;
  record(): Recording;
}

/** Kick off, then clear the pitch around the subject so nothing else interferes. */
const stage = (seed: number): { rt: MatchRuntime; input: ScriptInput; run: (s: number) => void; frames: MatchSnapshotState[] } => {
  const input = new ScriptInput();
  const rt = createMatch({ home: DefaultHomeTeam, away: DefaultAwayTeam, human: { side: 'home', input, directionMapper: mapper }, seed });
  const frames: MatchSnapshotState[] = [];
  const run = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      rt.coordinator.step(DT);
      input.endStep();
      const f = createMatchSnapshot(rt.world.players.length);
      copyMatchSnapshot(rt.coordinator.snapshot, f);
      frames.push(f);
    }
  };
  input.hold(['shortPass']);
  rt.coordinator.step(DT);
  input.endStep();
  input.release(['shortPass']);
  for (let i = 0; i < 48; i++) (rt.coordinator.step(DT), input.endStep());
  return { rt, input, run, frames };
};

const pivot = (rt: MatchRuntime): Player => rt.world.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;

/** Hands the keyboard to `player` (the lab reaches into the coordinator's switcher on purpose). */
const control = (rt: MatchRuntime, player: Player): void => {
  (rt.coordinator as unknown as { sys: { switcher: { switchTo(id: number): void } } }).sys.switcher.switchTo(player.id);
};

/** Subject in open space facing +X; optionally with the ball at its feet. */
const openSpace = (rt: MatchRuntime, subject: Player, withBall: boolean, x = 0): void => {
  const w = rt.world;
  for (const p of w.players) if (p !== subject) p.placeAt(p.side === 'home' ? -18 : 18, -9 + p.id * 2, 0);
  subject.placeAt(x, 0, 0);
  if (withBall) {
    w.ball.placeAt(x + 0.3, 0);
    w.possession.gainControl(subject.id, 'home', rt.coordinator.simulationTime);
  } else {
    w.ball.placeAt(x, 8);
    w.possession.loseControl();
  }
};

const scripted = (
  id: string,
  label: string,
  group: Scenario['group'],
  opts: {
    seed: number;
    withBall?: boolean;
    pre?: number;
    steps: readonly Step[];
    duration: number;
    instants: readonly number[];
    reference: 'contact' | 'skill' | 'action' | { time: number };
    referenceLabel: string;
    front?: boolean;
    arrange?: (rt: MatchRuntime, subject: Player) => Player;
  },
): Scenario => ({
  id,
  label,
  group,
  instants: opts.instants,
  referenceLabel: opts.referenceLabel,
  ...(opts.front ? { front: true } : {}),
  record(): Recording {
    const { rt, input, run, frames } = stage(opts.seed);
    let subject = pivot(rt);
    openSpace(rt, subject, opts.withBall ?? true);
    if (opts.arrange) subject = opts.arrange(rt, subject);
    if (!subject.isGoalkeeper) control(rt, subject);
    run(opts.pre ?? 0.4);
    // The switcher may have picked somebody else when the ball changed hands.
    if (!subject.isGoalkeeper && opts.arrange) control(rt, subject);
    const start = frames.length;
    let t = 0;
    for (const [at, kind, keys] of opts.steps) {
      if (at > t) run(at - t);
      t = Math.max(t, at);
      if (kind === 'hold') input.hold(keys);
      else input.release(keys);
    }
    run(Math.max(0, opts.duration - t));
    const id = subject.id;
    let reference = start;
    const ref = opts.reference;
    if (typeof ref === 'object') reference = start + Math.round(ref.time / DT);
    else {
      for (let i = start + 1; i < frames.length; i++) {
        const p = frames[i]!.players[id]!;
        const q = frames[i - 1]!.players[id]!;
        const hit =
          ref === 'contact'
            ? p.action === 'kick' && p.actionPhase !== 'windup' && q.actionPhase === 'windup'
            : ref === 'skill'
              ? p.action === 'skill' && q.action !== 'skill'
              : p.action !== 'none' && p.action !== q.action;
        if (hit) {
          reference = i;
          break;
        }
      }
    }
    return { frames, subjectId: id, reference };
  },
});

/** A walk-through without a match: the subject follows drawn velocities (m/s) and headings, for steps no key press isolates. */
const drawn = (
  id: string,
  label: string,
  opts: { duration: number; instants: readonly number[]; at: number; ball?: { x: number; z: number }; move: (t: number) => { vx: number; vz: number; facing: number } },
): Scenario => ({
  id,
  label,
  group: 'locomotion',
  instants: opts.instants,
  referenceLabel: 's',
  record(): Recording {
    const { rt } = stage(3);
    const subject = pivot(rt);
    const frames: MatchSnapshotState[] = [];
    let x = 0;
    let z = 0;
    for (let i = 0; i < Math.round(opts.duration / DT); i++) {
      const f = createMatchSnapshot(rt.world.players.length);
      copyMatchSnapshot(rt.coordinator.snapshot, f);
      const { vx, vz, facing } = opts.move(i * DT);
      x += vx * DT;
      z += vz * DT;
      const p = f.players[subject.id]!;
      Object.assign(p, { x, z, vx, vz, facing, speed: Math.hypot(vx, vz), action: 'none', hasBall: false, sprinting: false });
      f.possession.state = 'free';
      f.possession.ownerId = null;
      Object.assign(f.ball, { x: opts.ball?.x ?? 6, y: 0.11, z: opts.ball?.z ?? 0, vx: 0, vy: 0, vz: 0 });
      f.time = i * DT;
      frames.push(f);
    }
    return { frames, subjectId: subject.id, reference: Math.round(opts.at / DT) };
  },
});

const ramp = (t: number, from: number, to: number): number => Math.min(1, Math.max(0, (t - from) / (to - from)));

export const SCENARIOS: readonly Scenario[] = [
  // --- locomotion ----------------------------------------------------------------
  scripted('jog', 'Jog', 'locomotion', {
    seed: 3,
    withBall: false,
    steps: [[0, 'hold', ['right']]],
    duration: 1.4,
    instants: [0, 0.06, 0.12, 0.18, 0.24, 0.3],
    reference: { time: 1.0 },
    referenceLabel: 's into the stride',
  }),
  scripted('sprint', 'Sprint', 'locomotion', {
    seed: 3,
    withBall: false,
    steps: [[0, 'hold', ['right', 'sprint']]],
    duration: 1.8,
    instants: [0, 0.05, 0.1, 0.15, 0.2, 0.25],
    reference: { time: 1.4 },
    referenceLabel: 's into the stride',
  }),
  scripted('dribble', 'Dribble (jog)', 'locomotion', {
    seed: 4,
    steps: [[0, 'hold', ['right']]],
    duration: 1.6,
    instants: [0, 0.08, 0.16, 0.24, 0.32, 0.4],
    reference: { time: 1.0 },
    referenceLabel: 's into the dribble',
  }),
  scripted('sole', 'Standing with the ball', 'locomotion', {
    seed: 5,
    steps: [],
    duration: 1.2,
    instants: [0, 0.15, 0.3, 0.45, 0.6, 0.75],
    reference: { time: 0.2 },
    referenceLabel: 's',
  }),
  drawn('walk', 'Walk', { duration: 2.4, at: 1.4, instants: [0, 0.12, 0.24, 0.36, 0.48, 0.6], ball: { x: 30, z: 0 }, move: (t) => ({ vx: 1.4 * ramp(t, 0, 0.4), vz: 0, facing: 0 }) }),
  drawn('jogOn', 'Steady jog', { duration: 3, at: 2, instants: [0, 0.1, 0.2, 0.3, 0.4, 0.5], ball: { x: 40, z: 0 }, move: (t) => ({ vx: 3.8 * ramp(t, 0, 0.4), vz: 0, facing: 0 }) }),
  drawn('run', 'Steady sprint', { duration: 3, at: 2, instants: [0, 0.07, 0.14, 0.21, 0.28, 0.35], ball: { x: 40, z: 0 }, move: (t) => ({ vx: 7 * ramp(t, 0, 0.5), vz: 0, facing: 0 }) }),
  drawn('jockeySide', 'Sideways, facing the ball', { duration: 2, at: 1.1, instants: [0, 0.08, 0.16, 0.24, 0.32, 0.4], ball: { x: 5, z: 0 }, move: (t) => ({ vx: 0, vz: 2.6 * ramp(t, 0, 0.3), facing: 0 }) }),
  drawn('backpedal', 'Backwards, facing the ball', { duration: 2, at: 1.1, instants: [0, 0.08, 0.16, 0.24, 0.32, 0.4], ball: { x: 5, z: 0 }, move: (t) => ({ vx: -2.8 * ramp(t, 0, 0.3), vz: 0, facing: 0 }) }),
  drawn('stop', 'Sprint to a stop', { duration: 2.4, at: 1.35, instants: [0, 0.1, 0.2, 0.3, 0.45, 0.7], ball: { x: 14, z: 0 }, move: (t) => ({ vx: 6.6 * ramp(t, 0, 0.5) * (1 - ramp(t, 1.4, 1.85)), vz: 0, facing: 0 }) }),
  drawn('turnOnSpot', 'Turning on the spot', { duration: 2, at: 0.4, instants: [0, 0.15, 0.3, 0.45, 0.6, 0.9], ball: { x: 0, z: 6 }, move: (t) => ({ vx: 0, vz: 0, facing: 1.57 * ramp(t, 0.4, 0.9) }) }),
  // --- kicks ------------------------------------------------------------------------
  scripted('pass', 'Short pass (S)', 'kicks', {
    seed: 6,
    steps: [
      [0, 'hold', ['shortPass']],
      [DT, 'release', ['shortPass']],
    ],
    duration: 0.8,
    instants: [-0.1, -0.05, 0, 0.06, 0.12, 0.2],
    reference: 'contact',
    referenceLabel: 's from contact',
  }),
  scripted('shot', 'Shot (D)', 'kicks', {
    seed: 7,
    steps: [
      [0, 'hold', ['shoot']],
      [0.45, 'release', ['shoot']],
    ],
    duration: 1.2,
    instants: [-0.15, -0.08, -0.03, 0, 0.1, 0.25],
    reference: 'contact',
    referenceLabel: 's from contact',
  }),
  scripted('lofted', 'Lofted pass (A)', 'kicks', {
    seed: 8,
    steps: [
      [0, 'hold', ['loftedPass']],
      [DT, 'release', ['loftedPass']],
    ],
    duration: 0.8,
    instants: [-0.1, -0.05, 0, 0.06, 0.12, 0.2],
    reference: 'contact',
    referenceLabel: 's from contact',
  }),
  scripted('chip', 'Chip (Q + D)', 'kicks', {
    seed: 9,
    steps: [
      [0, 'hold', ['teammate', 'shoot']],
      [0.3, 'release', ['shoot', 'teammate']],
    ],
    duration: 1,
    instants: [-0.15, -0.08, -0.03, 0, 0.1, 0.25],
    reference: 'contact',
    referenceLabel: 's from contact',
  }),
  // --- skills -------------------------------------------------------------------------
  scripted('stepOver', 'Step-over (Shift)', 'skills', {
    seed: 10,
    steps: [
      [0, 'hold', ['skill']],
      [DT, 'release', ['skill']],
    ],
    duration: 0.9,
    instants: [0, 0.08, 0.16, 0.24, 0.32, 0.45],
    reference: 'skill',
    referenceLabel: 's from start',
  }),
  scripted('dragBack', 'Drag-back (Shift + back)', 'skills', {
    seed: 11,
    steps: [
      [0, 'hold', ['left', 'skill']],
      [DT, 'release', ['skill']],
      [0.5, 'release', ['left']],
    ],
    duration: 0.9,
    instants: [0, 0.07, 0.14, 0.21, 0.3, 0.42],
    reference: 'skill',
    referenceLabel: 's from start',
  }),
  scripted('sideStep', 'Side-step (Shift + side)', 'skills', {
    seed: 12,
    steps: [
      [0, 'hold', ['up', 'skill']],
      [DT, 'release', ['skill']],
      [0.4, 'release', ['up']],
    ],
    duration: 0.8,
    instants: [0, 0.06, 0.12, 0.18, 0.26, 0.36],
    reference: 'skill',
    referenceLabel: 's from start',
  }),
  scripted('burst', 'Knock-on burst (Shift + forward)', 'skills', {
    seed: 13,
    steps: [
      [0, 'hold', ['right', 'sprint', 'skill']],
      [DT, 'release', ['skill']],
    ],
    duration: 1,
    instants: [0, 0.08, 0.16, 0.24, 0.36, 0.5],
    reference: 'skill',
    referenceLabel: 's from start',
  }),
  scripted('fakeShot', 'Fake shot (D then S)', 'skills', {
    seed: 14,
    steps: [
      [0, 'hold', ['shoot']],
      [0.2, 'hold', ['shortPass']],
      [0.2 + DT, 'release', ['shortPass', 'shoot']],
    ],
    duration: 1,
    instants: [0, 0.07, 0.14, 0.22, 0.32, 0.44],
    reference: 'skill',
    referenceLabel: 's from start',
  }),
  // --- tricks: Shift follow-ups (and Shift + forward into a close defender) ---------
  scripted('elastico', 'Elastico (Shift + side, then the other side)', 'tricks', {
    seed: 20,
    steps: [
      [0, 'hold', ['up', 'skill']],
      [0.1, 'release', ['up']],
      [0.12, 'hold', ['down']],
      [0.35, 'release', ['down', 'skill']],
    ],
    duration: 1,
    instants: [0, 0.08, 0.16, 0.24, 0.34, 0.48],
    reference: 'skill',
    referenceLabel: 's from start',
  }),
  scripted('roulette', 'Roulette (Shift + back, then a side)', 'tricks', {
    seed: 21,
    steps: [
      [0, 'hold', ['left', 'skill']],
      [0.08, 'release', ['left']],
      [0.1, 'hold', ['up']],
      [0.2, 'release', ['up', 'skill']],
    ],
    duration: 1.1,
    instants: [0, 0.14, 0.28, 0.42, 0.56, 0.72],
    reference: 'skill',
    referenceLabel: 's from start',
    arrange: (rt, subject) => {
      rt.world.team('away').getOutfieldPlayers()[0]!.placeAt(subject.position.x + 1.3, subject.position.z - 0.6, Math.PI);
      return subject;
    },
  }),
  scripted('bodyFeint', 'Body feint (Shift twice)', 'tricks', {
    seed: 22,
    steps: [
      [0, 'hold', ['skill']],
      [DT, 'release', ['skill']],
      [0.1, 'hold', ['skill']],
      [0.1 + DT, 'release', ['skill']],
    ],
    duration: 0.8,
    instants: [0, 0.08, 0.14, 0.2, 0.28, 0.38],
    reference: 'skill',
    referenceLabel: 's from start',
  }),
  scripted('rainbow', 'Rainbow flick (Shift + back, then forward)', 'tricks', {
    seed: 23,
    steps: [
      [0, 'hold', ['left', 'skill']],
      [0.06, 'release', ['left']],
      [0.08, 'hold', ['right']],
      [0.25, 'release', ['skill']],
    ],
    duration: 1.8,
    instants: [0, 0.1, 0.2, 0.4, 0.7, 1.05],
    reference: 'skill',
    referenceLabel: 's from start',
  }),
  scripted('sombrero', 'Sombrero (rainbow input, defender close)', 'tricks', {
    seed: 24,
    steps: [
      [0, 'hold', ['left', 'skill']],
      [0.06, 'release', ['left']],
      [0.08, 'hold', ['right']],
      [0.25, 'release', ['skill']],
    ],
    duration: 1.8,
    instants: [0, 0.1, 0.2, 0.4, 0.7, 1.05],
    reference: 'skill',
    referenceLabel: 's from start',
    arrange: (rt, subject) => {
      rt.world.team('away').getOutfieldPlayers()[0]!.placeAt(subject.position.x + 1.9, subject.position.z, Math.PI);
      return subject;
    },
  }),
  scripted('nutmeg', 'Nutmeg (Shift + forward, defender close)', 'tricks', {
    seed: 25,
    steps: [
      [0, 'hold', ['right', 'skill']],
      [DT, 'release', ['skill']],
    ],
    duration: 1.2,
    instants: [0, 0.06, 0.14, 0.26, 0.42, 0.62],
    reference: 'skill',
    referenceLabel: 's from start',
    arrange: (rt, subject) => {
      rt.world.team('away').getOutfieldPlayers()[0]!.placeAt(subject.position.x + 1.35, subject.position.z, Math.PI);
      return subject;
    },
  }),
  scripted('rabona', 'Rabona shot (Shift + D)', 'tricks', {
    seed: 26,
    steps: [
      [0, 'hold', ['skill', 'shoot']],
      [0.25, 'release', ['shoot', 'skill']],
    ],
    duration: 1,
    instants: [-0.2, -0.12, -0.06, 0, 0.08, 0.2],
    reference: 'contact',
    referenceLabel: 's from contact',
  }),
  // --- defending ----------------------------------------------------------------------
  ...(['tackle', 'slide'] as const).map((kind) =>
    scripted(kind, kind === 'tackle' ? 'Standing tackle (D)' : 'Sliding tackle (A)', 'defending', {
      seed: 15,
      withBall: false,
      // Pressed at once: given time, the carrier would simply walk away from the tackle.
      pre: 0.02,
      steps: [
        [0, 'hold', [kind === 'tackle' ? 'shoot' : 'loftedPass']],
        [DT, 'release', [kind === 'tackle' ? 'shoot' : 'loftedPass']],
      ],
      duration: 1.2,
      instants: kind === 'tackle' ? [0, 0.06, 0.12, 0.2, 0.3, 0.45] : [0, 0.08, 0.16, 0.28, 0.45, 0.7],
      reference: 'action',
      referenceLabel: 's from start',
      arrange: (rt, subject) => {
        const w = rt.world;
        const carrier = w.team('away').getOutfieldPlayers()[0]!;
        carrier.placeAt(kind === 'tackle' ? 1.2 : 2.0, 0, Math.PI);
        w.ball.placeAt(kind === 'tackle' ? 0.85 : 1.6, 0);
        w.possession.gainControl(carrier.id, 'away', rt.coordinator.simulationTime);
        return subject;
      },
    }),
  ),
  scripted('tackled', 'Knocked off balance', 'defending', {
    seed: 19,
    withBall: true,
    pre: 0.3,
    steps: [],
    duration: 1.2,
    instants: [0, 0.08, 0.16, 0.26, 0.4, 0.6],
    reference: 'action',
    referenceLabel: 's from the challenge',
    arrange: (rt, subject) => {
      const at = rt.coordinator.simulationTime + 0.35;
      const step = rt.coordinator.step.bind(rt.coordinator);
      let done = false;
      rt.coordinator.step = (dt: number): void => {
        if (!done && rt.coordinator.simulationTime >= at) {
          done = true;
          rt.world.possession.loseControl();
          rt.world.ball.kick(new Vec3(-3, 0, 2));
          subject.stumble(GameplayConfig.tackle.victimStumble);
        }
        step(dt);
      };
      return subject;
    },
  }),
  // --- keeper -------------------------------------------------------------------------
  scripted('gkDive', 'Keeper dive', 'keeper', {
    seed: 16,
    withBall: false,
    pre: 0,
    steps: [],
    duration: 1.6,
    instants: [0, 0.08, 0.16, 0.26, 0.4, 0.7],
    reference: 'action',
    referenceLabel: 's from start',
    arrange: (rt) => {
      const w = rt.world;
      const keeper = w.team('home').getGoalkeeper()!;
      const shooter = w.team('away').getOutfieldPlayers()[0]!;
      keeper.placeAt(-19.2, 0, 0);
      shooter.placeAt(-9, 0.5, Math.PI);
      w.ball.placeAt(-9.4, 0.5);
      w.possession.gainControl(shooter.id, 'away', rt.coordinator.simulationTime);
      w.possession.release('shot', shooter.id, 'away', rt.coordinator.simulationTime);
      w.ball.kick(new Vec3(-17, 3, 1.4));
      return keeper;
    },
  }),
  scripted('gkParry', 'Keeper parry (hard shot)', 'keeper', {
    seed: 27,
    withBall: false,
    front: true,
    pre: 0,
    steps: [],
    duration: 1.8,
    instants: [0.2, 0.3, 0.38, 0.46, 0.6, 0.9],
    reference: { time: 0 },
    referenceLabel: 's from the shot',
    arrange: (rt) => {
      const w = rt.world;
      const keeper = w.team('home').getGoalkeeper()!;
      const shooter = w.team('away').getOutfieldPlayers()[0]!;
      keeper.placeAt(-19.2, 0, 0);
      shooter.placeAt(-9, 0.2, Math.PI);
      w.ball.placeAt(-9.4, 0.2);
      w.possession.gainControl(shooter.id, 'away', rt.coordinator.simulationTime);
      w.possession.release('shot', shooter.id, 'away', rt.coordinator.simulationTime);
      w.ball.kick(new Vec3(-24, 2.2, 3.2));
      return keeper;
    },
  }),
  scripted('gkGetUp', 'Keeper getting up', 'keeper', {
    seed: 27,
    withBall: false,
    front: true,
    pre: 0,
    steps: [],
    duration: 1.8,
    instants: [0.7, 1.0, 1.1, 1.2, 1.3, 1.42],
    reference: { time: 0 },
    referenceLabel: 's from the shot',
    arrange: (rt) => {
      const w = rt.world;
      const keeper = w.team('home').getGoalkeeper()!;
      const shooter = w.team('away').getOutfieldPlayers()[0]!;
      keeper.placeAt(-19.2, 0, 0);
      shooter.placeAt(-9, 0.2, Math.PI);
      w.ball.placeAt(-9.4, 0.2);
      w.possession.gainControl(shooter.id, 'away', rt.coordinator.simulationTime);
      w.possession.release('shot', shooter.id, 'away', rt.coordinator.simulationTime);
      w.ball.kick(new Vec3(-24, 2.2, 3.2));
      return keeper;
    },
  }),
  scripted('gkCatchLow', 'Keeper catch, low', 'keeper', {
    seed: 28,
    withBall: false,
    pre: 0,
    steps: [],
    duration: 1.8,
    instants: [0.5, 0.75, 0.85, 0.95, 1.1, 1.4],
    reference: { time: 0 },
    referenceLabel: 's from the shot',
    arrange: (rt) => {
      const w = rt.world;
      const keeper = w.team('home').getGoalkeeper()!;
      const shooter = w.team('away').getOutfieldPlayers()[0]!;
      keeper.placeAt(-19.2, 0, 0);
      shooter.placeAt(-9, 0.2, Math.PI);
      w.ball.placeAt(-9.4, 0.2);
      w.possession.gainControl(shooter.id, 'away', rt.coordinator.simulationTime);
      w.possession.release('shot', shooter.id, 'away', rt.coordinator.simulationTime);
      w.ball.kick(new Vec3(-11, 0, 0.1));
      return keeper;
    },
  }),
  scripted('gkCatchHigh', 'Keeper catch, high', 'keeper', {
    seed: 29,
    withBall: false,
    pre: 0,
    steps: [],
    duration: 1.8,
    instants: [0.4, 0.65, 0.78, 0.88, 1.0, 1.3],
    reference: { time: 0 },
    referenceLabel: 's from the shot',
    arrange: (rt) => {
      const w = rt.world;
      const keeper = w.team('home').getGoalkeeper()!;
      const shooter = w.team('away').getOutfieldPlayers()[0]!;
      keeper.placeAt(-19.2, 0, 0);
      shooter.placeAt(-9, 0.2, Math.PI);
      w.ball.placeAt(-9.4, 0.2);
      w.possession.gainControl(shooter.id, 'away', rt.coordinator.simulationTime);
      w.possession.release('shot', shooter.id, 'away', rt.coordinator.simulationTime);
      w.ball.kick(new Vec3(-12, 5.6, 0));
      return keeper;
    },
  }),
  scripted('gkThrow', 'Keeper throw', 'keeper', {
    seed: 17,
    withBall: false,
    // The keeper with the ball in his hands is the user's: S rolls or throws it out.
    steps: [
      [0.6, 'hold', ['shortPass']],
      [0.6 + DT, 'release', ['shortPass']],
    ],
    duration: 1.6,
    instants: [-0.3, -0.06, 0, 0.08, 0.16, 0.3],
    reference: 'contact',
    referenceLabel: 's from release',
    arrange: (rt) => {
      const w = rt.world;
      const keeper = w.team('home').getGoalkeeper()!;
      keeper.placeAt(-18.5, 0, 0);
      w.possession.holdByGoalkeeper(keeper.id, 'home', rt.coordinator.simulationTime);
      return keeper;
    },
  }),
  scripted('gkKick', 'Keeper long kick (A)', 'keeper', {
    seed: 17,
    withBall: false,
    // Dropped from the hands on to the foot.
    steps: [
      [0.6, 'hold', ['loftedPass']],
      [0.6 + DT, 'release', ['loftedPass']],
    ],
    duration: 1.6,
    instants: [-0.3, -0.14, -0.07, 0, 0.08, 0.2],
    reference: 'contact',
    referenceLabel: 's from release',
    arrange: (rt) => {
      const w = rt.world;
      const keeper = w.team('home').getGoalkeeper()!;
      keeper.placeAt(-18.5, 0, 0);
      w.possession.holdByGoalkeeper(keeper.id, 'home', rt.coordinator.simulationTime);
      return keeper;
    },
  }),
  scripted('celebrate', 'Goal celebration', 'keeper', {
    seed: 18,
    withBall: false,
    pre: 0,
    steps: [],
    duration: 2.3,
    instants: [0, 0.28, 0.55, 0.86, 1.48, 1.85],
    reference: 'action',
    referenceLabel: 's from goal',
    arrange: (rt, subject) => {
      subject.placeAt(13, 0, 0);
      rt.coordinator.stageBall(19.95, 0, null);
      rt.world.possession.release('shot', subject.id, subject.side, rt.coordinator.simulationTime);
      rt.world.ball.kick(new Vec3(20, 0, 0));
      return subject;
    },
  }),
];

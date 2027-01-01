import { describe, expect, it } from 'vitest';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch, type MatchRuntime } from '../src/application/MatchFactory';
import type { Player } from '../src/domain/entities/Player';
import { SeededRandom } from '../src/domain/math/SeededRandom';
import { Vec2 } from '../src/domain/math/Vec';
import { copyMatchSnapshot, createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { PitchGeometry } from '../src/domain/models/PitchGeometry';
import { PlayerAttributes, type AttributeValues } from '../src/domain/models/PlayerAttributes';
import { PlayerCommand } from '../src/domain/models/PlayerCommand';
import type { TeamSetup } from '../src/domain/models/TeamSetup';
import type { PlayerRole } from '../src/domain/models/Types';
import { usesWeakFoot } from '../src/domain/rules/Footedness';
import { ATTRIBUTE_KEYS, repairTeam } from '../src/domain/rules/RosterRules';
import { BallControlSystem } from '../src/simulation/actions/BallControlSystem';
import { DribblingSystem } from '../src/simulation/actions/DribblingSystem';
import { ShootingSystem } from '../src/simulation/actions/ShootingSystem';
import { PerceptionMemory, perceivedView } from '../src/simulation/ai/Perception';
import type { ITacticalBoard, TacticalAssignment } from '../src/simulation/ai/TeamTactics';
import { AIController } from '../src/simulation/controllers/AIController';
import { MovementSystem } from '../src/simulation/movement/MovementSystem';
import { SystemScheduler, system } from '../src/simulation/SystemScheduler';
import { DT, humanMatch } from './support/TestHarness';

/** The default team with some ratings changed for the players in the given roles. */
const teamWith = (base: TeamSetup, patches: Partial<Record<PlayerRole, Partial<AttributeValues>>>): TeamSetup => ({
  ...base,
  players: base.players.map((p) => (patches[p.role] ? { ...p, attributes: { ...p.attributes, ...patches[p.role] } } : p)),
});

const matchWith = (home: TeamSetup, away: TeamSetup = DefaultAwayTeam, seed = 5): MatchRuntime => createMatch({ home, away, seed });

const byRole = (rt: MatchRuntime, side: 'home' | 'away', role: PlayerRole): Player =>
  rt.world.team(side).getPlayers().find((p) => p.identity.role === role)!;

/** Everyone out of the way, in a column by the far boards. */
const clearPitch = (rt: MatchRuntime): void => {
  for (const p of rt.world.players) p.placeAt(-19, -9 + p.id * 1.8, 0);
};

const spread = (values: number[]): number => {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
};

describe('System scheduler', () => {
  it('runs systems in registration order and inserts after a named one', () => {
    const log: string[] = [];
    const s = new SystemScheduler()
      .add(system('a', () => log.push('a')))
      .add(system('c', () => log.push('c')))
      .addAfter('a', system('b', () => log.push('b')));
    expect(s.order).toEqual(['a', 'b', 'c']);
    s.run({ dt: DT, time: 0, snapshot: createMatchSnapshot(10) });
    expect(log).toEqual(['a', 'b', 'c']);
    expect(() => s.add(system('a', () => undefined))).toThrow();
    expect(() => s.addAfter('nope', system('d', () => undefined))).toThrow();
  });

  it('the match pipeline decides before it acts, publishes, then remembers what it published', () => {
    const order = matchWith(DefaultHomeTeam).coordinator.systemOrder;
    const at = (id: string): number => order.indexOf(id);
    for (const id of ['tactics', 'controllers', 'actions', 'movement', 'ball', 'rules', 'snapshot', 'perception', 'events']) {
      expect(at(id)).toBeGreaterThanOrEqual(0);
    }
    expect(at('tactics')).toBeLessThan(at('controllers'));
    expect(at('controllers')).toBeLessThan(at('actions'));
    expect(at('actions')).toBeLessThan(at('movement'));
    expect(at('movement')).toBeLessThan(at('ball'));
    expect(at('snapshot')).toBeLessThan(at('perception'));
    expect(order[order.length - 1]).toBe('events');
  });
});

describe('Attributes: agility, composure, first touch, weak foot, reaction', () => {
  it('every preset and default player carries all fourteen ratings', () => {
    expect(ATTRIBUTE_KEYS).toHaveLength(14);
    for (const team of [DefaultHomeTeam, DefaultAwayTeam]) {
      for (const p of team.players) for (const k of ATTRIBUTE_KEYS) expect(p.attributes[k]).toBeGreaterThanOrEqual(1);
    }
    const a = PlayerAttributes.preset('dribbler');
    expect(a.agi).toBe(94);
    expect(Object.keys(a.toValues()).sort()).toEqual([...ATTRIBUTE_KEYS].sort());
  });

  it('agility turns a running player faster', () => {
    const rt = matchWith(teamWith(DefaultHomeTeam, { PIV: { agi: 99, pac: 95 }, FIX: { agi: 10, pac: 95 } }));
    clearPitch(rt);
    const quick = byRole(rt, 'home', 'PIV');
    const slow = byRole(rt, 'home', 'FIX');
    quick.placeAt(0, -4, 0);
    slow.placeAt(0, 4, 0);
    const movement = new MovementSystem(rt.pitch);
    const commands: PlayerCommand[] = [];
    const run = (x: number, z: number, seconds: number): void => {
      for (const p of [quick, slow]) {
        const c = (commands[p.id] ??= new PlayerCommand());
        c.reset();
        c.move.set(x, z);
        c.speedTier = 'jog';
      }
      for (let i = 0; i < Math.round(seconds / DT); i++) movement.update([quick, slow], commands, null, DT);
    };
    run(1, 0, 1); // up to pace along +x
    run(0, 1, 0.12); // then turn 90 degrees
    const turned = (p: Player): number => Math.atan2(p.velocity.z, p.velocity.x);
    expect(turned(quick)).toBeGreaterThan(turned(slow) + 0.1);
    expect(quick.facing).toBeGreaterThan(slow.facing);
  });

  it('first touch kills a hard pass that a poor first touch cannot', () => {
    const outcome = (ftc: number): boolean => {
      const rt = matchWith(teamWith(DefaultHomeTeam, { PIV: { ftc } }));
      clearPitch(rt);
      const receiver = byRole(rt, 'home', 'PIV');
      receiver.placeAt(0, 0, Math.PI); // facing the ball
      const control = new BallControlSystem(rt.world, new DribblingSystem(rt.world));
      rt.world.ball.placeAt(-0.45, 0); // on his foot
      rt.world.ball.kick({ x: 19, y: 0, z: 0 } as never);
      control.updateLooseBall([], 10);
      return rt.world.possession.ownerId === receiver.id && rt.world.possession.state === 'controlled';
    };
    expect(outcome(99)).toBe(true);
    expect(outcome(15)).toBe(false);
  });

  /** Fires `n` shots from 9 m, aimed at the left post, and returns their headings and speeds. */
  const shots = (patch: Partial<AttributeValues>, opts: { pressed: boolean; facingOffset: number; n?: number }): { headings: number[]; speed: number } => {
    const rt = matchWith(teamWith(DefaultHomeTeam, { PIV: patch }), DefaultAwayTeam, 9);
    clearPitch(rt);
    const shooter = byRole(rt, 'home', 'PIV');
    const dir = rt.world.attackDirection('home');
    const goalX = dir * rt.pitch.halfLength;
    const sx = goalX - dir * 9;
    const heading = Math.atan2(0, goalX - sx) + opts.facingOffset;
    shooter.placeAt(sx, 0, heading);
    if (opts.pressed) byRole(rt, 'away', 'FIX').placeAt(sx + dir * 0.9, 0.4, 0);
    const shooting = new ShootingSystem(rt.world);
    const headings: number[] = [];
    let speed = 0;
    const n = opts.n ?? 160;
    for (let i = 0; i < n; i++) {
      rt.world.ball.placeAt(sx + dir * 0.3, 0);
      shooting.execute(shooter, 'normal', 0.6, new Vec2(0, 1), rt.coordinator.snapshot, 10 + i);
      const v = rt.world.ball.velocity;
      headings.push(Math.atan2(v.z, v.x));
      speed += Math.hypot(v.x, v.z) / n;
    }
    return { headings, speed };
  };

  it('composure keeps a shot under pressure on target', () => {
    const calm = spread(shots({ cmp: 99 }, { pressed: true, facingOffset: 0 }).headings);
    const nervous = spread(shots({ cmp: 1 }, { pressed: true, facingOffset: 0 }).headings);
    expect(nervous).toBeGreaterThan(calm * 1.15);
  });

  it('a strike sharply to the strong-foot side uses the weak foot', () => {
    expect(usesWeakFoot(0, 1, 0, 'right', 0.7)).toBe(false); // straight ahead
    expect(usesWeakFoot(0, 0.3, -1, 'right', 0.7)).toBe(false); // across the body (to his left)
    expect(usesWeakFoot(0, 0.3, 1, 'right', 0.7)).toBe(true); // sharply to his right
    expect(usesWeakFoot(0, 0.3, 1, 'left', 0.7)).toBe(false);
    expect(usesWeakFoot(0, 0.3, -1, 'left', 0.7)).toBe(true);
  });

  it('a poor weak foot sprays and softens those strikes', () => {
    // Facing well to the left of goal, so the goal is sharply to the right-footer's right.
    const dir = 1;
    const offset = -dir * 1.0;
    const two = shots({ wkf: 99 }, { pressed: false, facingOffset: offset });
    const one = shots({ wkf: 5 }, { pressed: false, facingOffset: offset });
    expect(spread(one.headings)).toBeGreaterThan(spread(two.headings) * 1.5);
    expect(one.speed).toBeLessThan(two.speed * 0.95);
  });
});

describe('Ball control phases', () => {
  const setUp = (): { rt: MatchRuntime; owner: Player; run: (s: number, hold?: Parameters<ReturnType<typeof humanMatch>['input']['hold']>) => void } => {
    const m = humanMatch(31);
    m.input.hold('shortPass');
    m.run(0.02);
    m.input.release('shortPass');
    m.run(0.4);
    const rt = m.runtime;
    const owner = byRole(rt, 'home', 'PIV');
    clearPitch(rt);
    owner.placeAt(4, 0, 0);
    rt.world.ball.placeAt(4.3, 0);
    rt.world.possession.gainControl(owner.id, 'home', rt.coordinator.simulationTime);
    const dribbling = (rt.coordinator as unknown as { sys: { dribbling: DribblingSystem } }).sys.dribbling;
    dribbling.onGainedControl(owner.id, rt.coordinator.simulationTime);
    const run = (s: number, hold: Parameters<typeof m.input.hold> = []): void => {
      m.input.hold(...hold);
      m.run(s);
      m.input.release(...hold);
    };
    return { rt, owner, run };
  };

  it('receiving, then dribbling, holding, shielding and contested', () => {
    const { rt, owner, run } = setUp();
    const phase = (): string | null => rt.coordinator.snapshot.possession.phase;
    run(DT);
    expect(phase()).toBe('receiving');
    run(0.5, ['right']);
    expect(phase()).toBe('dribbling');
    run(0.8);
    expect(phase()).toBe('holding');
    // A challenger arrives: with C held the ball is screened, without it it is contested.
    const rival = byRole(rt, 'away', 'FIX');
    rival.placeAt(owner.position.x + 0.95, owner.position.z, Math.PI);
    run(0.2, ['precise']);
    expect(phase()).toBe('shielding');
    rival.placeAt(owner.position.x + 0.95, owner.position.z, Math.PI);
    run(DT * 2);
    expect(phase()).toBe('contested');
  });

  it('a ball still being received is easier to win than a shielded one', () => {
    const rt = matchWith(DefaultHomeTeam);
    const dribbling = (rt.coordinator as unknown as { sys: { dribbling: DribblingSystem } }).sys.dribbling;
    clearPitch(rt);
    const owner = byRole(rt, 'home', 'PIV');
    owner.placeAt(0, 0, 0);
    rt.world.ball.placeAt(0.3, 0);
    rt.world.possession.gainControl(owner.id, 'home', 5);
    dribbling.onGainedControl(owner.id, 5);
    expect(dribbling.controlPhase(owner.id, 5.1)).toBe('receiving');
    expect(dribbling.controlPhase(owner.id, 5.5)).not.toBe('receiving');
    expect(dribbling.controlPhase(byRole(rt, 'home', 'FIX').id, 5.5)).toBeNull();
  });
});

describe('Perception (reaction delay)', () => {
  it('remembers the recent past and serves the frame a delay ago', () => {
    const mem = new PerceptionMemory(10);
    const s = createMatchSnapshot(10);
    expect(mem.view(0, 0.1)).toBeNull();
    for (let i = 1; i <= 30; i++) {
      s.time = i * DT;
      s.ball.x = i;
      mem.record(s, s.time);
    }
    const now = 30 * DT;
    expect(mem.view(now, 0)!.ball.x).toBe(30);
    expect(mem.view(now, 0.1)!.ball.x).toBe(18);
    expect(mem.view(now, 99)!.ball.x).toBe(1); // older than memory: the oldest frame
  });

  it('sees opponents where they were, carried on at their old velocity; teammates exactly', () => {
    const truth = createMatchSnapshot(10);
    const past = createMatchSnapshot(10);
    truth.time = 1;
    past.time = 0.8;
    const opp = 7;
    const mate = 2;
    for (const s of [truth, past]) {
      s.players[opp]!.side = 'away';
      s.players[mate]!.side = 'home';
    }
    // The carrier ran along +x, then cut to +z in the last 0.2 s.
    Object.assign(past.players[opp]!, { x: 0, z: 0, vx: 5, vz: 0 });
    Object.assign(truth.players[opp]!, { x: 0.5, z: 0.8, vx: 0, vz: 5 });
    Object.assign(truth.players[mate]!, { x: 3, z: 3 });
    const out: MatchSnapshotState = createMatchSnapshot(10);
    perceivedView(truth, past, 0.2, 'home', out);
    expect(out.players[opp]!.x).toBeCloseTo(1, 6); // still believed to be running along +x
    expect(out.players[opp]!.z).toBeCloseTo(0, 6);
    expect(out.players[mate]!.x).toBe(3);
    copyMatchSnapshot(truth, out);
    expect(perceivedView(truth, truth, 0.2, 'home', out).players[opp]!.z).toBeCloseTo(0.8, 6);
  });

  it('a slow reader still runs at the old line after a cut; a quick one follows it', () => {
    const pitch = new PitchGeometry();
    const make = (rea: number): AIController => {
      const assignment: TacticalAssignment = { kind: 'press', x: 0, z: 0, urgent: true, targetId: 7 };
      const board: ITacticalBoard = { side: 'home', assignment: () => assignment };
      const c = new AIController({ attributes: PlayerAttributes.preset('defender', { rea }), board, pitch, rng: new SeededRandom(1) });
      c.onAttach(1);
      return c;
    };
    const slow = make(1);
    const quick = make(99);
    expect(slow.perceptionDelay).toBeCloseTo(0.26, 6);
    expect(quick.perceptionDelay).toBeCloseTo(0.08, 2);

    // Defender (home, id 1) at the origin; the away carrier (id 7) 2 m ahead, who has
    // just cut from running along +x to running along +z.
    const at = (time: number, x: number, z: number, vx: number, vz: number): MatchSnapshotState => {
      const s = createMatchSnapshot(10);
      s.time = time;
      s.phase = 'inPlay';
      s.attackDirection.home = 1;
      s.attackDirection.away = -1;
      for (const p of s.players) p.side = p.id < 5 ? 'home' : 'away';
      Object.assign(s.players[1]!, { x: -2, z: 0, id: 1 });
      Object.assign(s.players[7]!, { x, z, vx, vz, id: 7, hasBall: true });
      Object.assign(s.ball, { x: x + 0.3, z, vx, vz });
      s.possession.state = 'controlled';
      s.possession.ownerId = 7;
      s.possession.ownerSide = 'away';
      return s;
    };
    const now = at(1, 0, 0.9, 0, 4.5);
    const old = at(0.74, -0.2, -0.3, 4.5, 0);
    const recent = at(0.92, 0, 0.55, 0, 4.5);
    const perceive = (delay: number) => (delay > 0.2 ? old : recent);
    const zMove = (c: AIController): number =>
      c.decide({ snapshot: now, self: now.players[1]!, dt: DT, time: 1, perceive }).move.z;
    expect(zMove(quick)).toBeGreaterThan(zMove(slow) + 0.2);
  });
});

describe('Roster repair for the new ratings', () => {
  it('a roster saved before them gets them from the play style, or from its own ratings', () => {
    const old = JSON.parse(JSON.stringify(DefaultHomeTeam)) as { players: { attributes: Record<string, number>; playStyle?: string }[] };
    for (const p of old.players) for (const k of ['agi', 'cmp', 'ftc', 'wkf', 'rea']) delete p.attributes[k];
    old.players[1]!.playStyle = 'defender';
    old.players[2]!.playStyle = 'custom';
    Object.assign(old.players[2]!.attributes, { pac: 60, dri: 80, sho: 50, pas: 70, def: 40 });
    const { team, repaired } = repairTeam(old, DefaultAwayTeam);
    expect(repaired).toBe(true);
    const defender = PlayerAttributes.presetValues('defender');
    expect(team.players[1]!.attributes.rea).toBe(defender.rea);
    expect(team.players[1]!.attributes.agi).toBe(defender.agi);
    const custom = team.players[2]!.attributes;
    expect(custom.agi).toBe(70); // pace and dribbling
    expect(custom.cmp).toBe(60); // shooting and passing
    expect(custom.rea).toBe(50); // defending and pace
    for (const p of team.players) for (const k of ATTRIBUTE_KEYS) expect(p.attributes[k]).toBeGreaterThanOrEqual(1);
  });
});

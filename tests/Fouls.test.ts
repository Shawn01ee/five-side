import { describe, expect, it } from 'vitest';
import { IdleController } from '../src/application/Tutorial';
import { cuesForEvent } from '../src/audio/SoundCues';
import type { GameEventMap } from '../src/domain/events/GameEvents';
import { FutsalRules } from '../src/domain/rules/FutsalRules';
import { TacklingSystem } from '../src/simulation/actions/TacklingSystem';
import { cpuMatch, DT, humanMatch } from './support/TestHarness';

const activeSlide = (x: number, victimX: number, ballX: number, speed: number, victimFacing: number) => {
  const { world, coordinator } = cpuMatch(14);
  const tackler = world.player(4);
  const victim = world.player(6);
  for (const p of world.players) p.placeAt(p.side === 'home' ? -15 : 15, -9 + p.id, 0);
  tackler.placeAt(x, 0, 0);
  victim.placeAt(victimX, 0, victimFacing);
  coordinator.stageBall(ballX, 0, victim.id);
  tackler.startTackle(true, 1, 0, speed, { windup: 0, active: 0.38, recover: 0.7 });
  tackler.updateAction(DT);
  tackler.drive(speed, 0, 0);
  return { world, tackler, victim, system: new TacklingSystem(world) };
};

describe('Tackle foul contact', () => {
  it('allows a slide that reaches the ball first with a modest closing speed', () => {
    const { system, tackler } = activeSlide(-1.25, 0, -0.3, 4.1, Math.PI);
    expect(system.update(tackler, 0, DT)).toBeUndefined();
  });

  it('lets a slide that misses both player and ball finish without a call', () => {
    const { system, tackler } = activeSlide(-1.25, 4, 4.4, 7, 0);
    expect(system.update(tackler, 0, DT)).toBeUndefined();
  });

  it('calls a late standing tackle when the boot hits the opponent with the ball away', () => {
    const { world, tackler, victim, system } = activeSlide(-0.77, 0, 0.65, 4, Math.PI);
    tackler.cancelAction();
    tackler.startTackle(false, 1, 0, 4, { windup: 0, active: 0.16, recover: 0.3 });
    tackler.updateAction(DT);
    tackler.drive(4, 0, 0);

    expect(system.update(tackler, 0, DT)).toMatchObject({ victim, reason: 'lateContact' });
    expect(world.possession.ownerId).toBe(victim.id);
  });

  it('calls dangerous follow-through even if the slide has already played the ball', () => {
    const { system, tackler, victim } = activeSlide(-1.45, 0.3, -0.58, 6.6, 0);
    expect(system.update(tackler, 0, DT)).toBeUndefined();

    tackler.displace(0.55, 0);
    tackler.updateAction(DT);
    tackler.drive(6.6, 0, 0);
    expect(system.update(tackler, DT, DT)).toMatchObject({ victim, reason: 'fromBehind' });
  });

  it('uses the offender’s own penalty area after either change of ends', () => {
    const { pitch } = cpuMatch(9).world;
    const rules = new FutsalRules(pitch);
    expect(rules.evaluateTackleFoul('home', -1, { x: -17, z: 0 })).toEqual({ type: 'penalty', side: 'away', spotX: -14, spotZ: 0 });
    expect(rules.evaluateTackleFoul('home', 1, { x: 17, z: 0 })).toEqual({ type: 'penalty', side: 'away', spotX: 14, spotZ: 0 });
    expect(rules.evaluateTackleFoul('home', -1, { x: 17, z: 0 })).toEqual({ type: 'freeKick', side: 'away', spotX: 17, spotZ: 0 });
  });
});

describe('Foul restarts in a match', () => {
  function playFoul(contactX: number, human: boolean) {
    const m = human ? humanMatch(18) : null;
    const rt = m?.runtime ?? cpuMatch(18);
    const { world, coordinator } = rt;
    const tackler = world.player(coordinator.snapshot.controlledPlayerId ?? 4);
    const victim = world.player(6);
    for (const p of world.players) {
      if (p !== tackler) p.assignController(new IdleController());
      p.placeAt(p.side === 'home' ? 10 : 8, -8 + p.id, 0);
    }
    tackler.placeAt(contactX - 1.42, 0, 0);
    victim.placeAt(contactX, 0, 0);
    coordinator.stageBall(contactX + 0.42, 0, victim.id);
    const fouls: GameEventMap['FoulCalled'][] = [];
    coordinator.events.on('FoulCalled', (event) => fouls.push(event));
    if (m) {
      m.run(DT);
      tackler.drive(7, 0, DT); // at a run: he slides in at the pace he has
      m.input.hold('loftedPass');
      m.run(DT);
      m.input.release('loftedPass');
    } else {
      tackler.startTackle(true, 1, 0, 7.6, { windup: 0.08, active: 0.38, recover: 0.7 });
    }
    for (let i = 0; i < 60 && !fouls.length; i++) coordinator.step(DT);
    return { rt, fouls, tackler, victim };
  }

  it('whistles once and gives a direct free kick for the same tackle from either controller', () => {
    for (const human of [true, false]) {
      const { rt, fouls, tackler, victim } = playFoul(-4, human);
      const { coordinator, world } = rt;
      expect(fouls).toEqual([
        { tacklerId: tackler.id, victimId: victim.id, reason: 'fromBehind', restart: 'freeKick', fouls: 1, tenMetre: false, afterAdvantage: false },
      ]);
      expect(cuesForEvent({ name: 'FoulCalled', payload: fouls[0]! })[0]?.kind).toBe('whistle');
      expect(coordinator.match.restart).toMatchObject({ type: 'freeKick', side: 'away' });
      expect(coordinator.match.restart!.spotX).toBeCloseTo(-4, 1);
      expect(world.ball.speed).toBe(0);
      for (let i = 0; i < 130; i++) coordinator.step(DT);
      expect(coordinator.snapshot.restart.takerReady).toBe(true);
      expect(world.possession.state).toBe('dead');
      for (const p of world.home.getPlayers()) {
        expect(Math.hypot(p.position.x - world.ball.position.x, p.position.z - world.ball.position.z)).toBeGreaterThan(4.98);
      }
      expect(fouls).toHaveLength(1);
    }
  });

  it('uses the penalty spot, puts the keeper on the line and clears the area', () => {
    const { rt, fouls } = playFoul(-16, false);
    const { world, coordinator } = rt;
    expect(fouls[0]?.restart).toBe('penalty');
    expect(coordinator.match.restart).toEqual({ type: 'penalty', side: 'away', spotX: -14, spotZ: 0 });
    for (let i = 0; i < 130; i++) coordinator.step(DT);
    expect(coordinator.snapshot.restart.takerReady).toBe(true);
    expect(world.ball.position.x).toBe(-14);
    const keeper = world.home.getGoalkeeper()!;
    expect(keeper.position.x).toBe(-20);
    expect(Math.abs(keeper.position.z)).toBeLessThan(world.pitch.goalHalfWidth);
    for (const p of world.players) {
      if (p === keeper || p.id === coordinator.snapshot.restart.takerId) continue;
      expect(p.position.x).toBeGreaterThan(-14);
      expect(Math.hypot(p.position.x + 14, p.position.z)).toBeGreaterThanOrEqual(4.999);
      expect(world.pitch.isInPenaltyArea(p.position, -1)).toBe(false);
    }
  });

  it('allows the human penalty taker to shoot with D and restarts live play', () => {
    const m = humanMatch(9);
    const { coordinator } = m.runtime;
    coordinator.stageBall(14, 0, null);
    coordinator.match.awardRestart('penalty', 'home', 14, 0);
    m.run(1.05);
    const takerId = coordinator.snapshot.restart.takerId!;
    expect(coordinator.snapshot.controlledPlayerId).toBe(takerId);
    const kicks: GameEventMap['BallKicked'][] = [];
    coordinator.events.on('BallKicked', (e) => kicks.push(e));
    m.input.hold('shortPass');
    m.run(0.02);
    m.input.release('shortPass');
    m.run(0.17);
    expect(kicks).toHaveLength(0);
    m.input.hold('shoot');
    m.run(0.18);
    m.input.release('shoot');
    // He runs up first: the ball is struck about half a second later.
    m.run(0.1);
    expect(kicks).toHaveLength(0);
    m.run(0.6);
    expect(kicks[0]).toMatchObject({ playerId: takerId, kind: 'shot' });
    expect(coordinator.match.phase).toBe('inPlay');
  });

  it('counts an end-of-half penalty goal before going to half-time', () => {
    const m = humanMatch(9, 2);
    const { coordinator, world } = m.runtime;
    coordinator.stageBall(14, 0, null);
    coordinator.match.tick(1.997);
    coordinator.match.awardRestart('penalty', 'home', 14, 0);
    m.run(1.05);
    m.input.hold('shoot');
    m.run(0.18);
    m.input.release('shoot');
    for (let i = 0; i < 120 && coordinator.match.phase === 'penalty'; i++) m.run(DT);
    m.run(0.03);
    expect(coordinator.match.clockSeconds).toBe(2);
    expect(coordinator.match.phase).toBe('inPlay');

    // Put the ongoing penalty shot on the goal line, clear of the keeper.
    world.ball.placeAt(19.99, 1.1, 0.8);
    world.ball.kick({ x: 20, y: 0, z: 0 });
    m.run(0.05);
    expect(coordinator.match.score.home).toBe(1);
    expect(coordinator.match.phase).toBe('goal');
    m.run(3.3);
    expect(coordinator.match.phase).toBe('halfTime');
  });

  it('the CPU shoots a penalty automatically', () => {
    const { coordinator } = cpuMatch(29);
    coordinator.stageBall(14, 0, null);
    coordinator.match.awardRestart('penalty', 'home', 14, 0);
    const kicks: GameEventMap['BallKicked'][] = [];
    coordinator.events.on('BallKicked', (e) => kicks.push(e));
    for (let i = 0; i < 540 && kicks.length === 0; i++) coordinator.step(DT);
    expect(kicks[0]).toMatchObject({ kind: 'shot' });
    expect(coordinator.match.phase).toBe('inPlay');
  });
});

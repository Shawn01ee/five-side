import { describe, expect, it } from 'vitest';
import { IdleController } from '../src/application/Tutorial';
import { GameplayConfig } from '../src/config/GameplayConfig';
import type { GameEventMap } from '../src/domain/events/GameEvents';
import { FutsalRules } from '../src/domain/rules/FutsalRules';
import { DisciplineSystem } from '../src/simulation/DisciplineSystem';
import { cpuMatch, DT, humanMatch } from './support/TestHarness';

const cfg = GameplayConfig.discipline;

describe('Ten-metre kick from accumulated fouls (rules)', () => {
  const rules = new FutsalRules(cpuMatch(3).world.pitch);

  it('takes it from the second penalty mark when the foul was farther out', () => {
    expect(rules.evaluateTackleFoul('home', -1, { x: 3, z: 4 }, true)).toEqual({ type: 'freeKick', side: 'away', spotX: -10, spotZ: 0, tenMetre: true });
    expect(rules.evaluateTackleFoul('away', 1, { x: -3, z: -4 }, true)).toMatchObject({ spotX: 10, spotZ: 0, tenMetre: true });
  });

  it('keeps the spot of the foul when it was nearer the goal than the mark', () => {
    expect(rules.evaluateTackleFoul('home', -1, { x: -12.5, z: 5 }, true)).toEqual({ type: 'freeKick', side: 'away', spotX: -12.5, spotZ: 5, tenMetre: true });
  });

  it('is still a penalty inside the area, and an ordinary kick below the limit', () => {
    expect(rules.evaluateTackleFoul('home', -1, { x: -17, z: 0 }, true)).toMatchObject({ type: 'penalty' });
    expect(rules.evaluateTackleFoul('home', -1, { x: 3, z: 4 }, false)).toEqual({ type: 'freeKick', side: 'away', spotX: 3, spotZ: 4 });
  });
});

describe('DisciplineSystem', () => {
  const setup = () => {
    const { world } = cpuMatch(5);
    return { world, d: new DisciplineSystem(world) };
  };
  const outfield = (world: ReturnType<typeof setup>['world'], side: 'home' | 'away', i = 0) => world.team(side).getOutfieldPlayers()[i]!;

  it('lets a team commit five fouls a half; the sixth is accumulated; a new half starts the count again', () => {
    const { world, d } = setup();
    const p = outfield(world, 'home');
    const q = outfield(world, 'home', 1);
    const r = outfield(world, 'home', 2);
    const flags = [p, q, r, p, q, r].map((x) => d.record(x, 'minor').accumulated);
    expect(flags).toEqual([false, false, false, false, false, true]);
    expect(d.count.home).toBe(6);
    expect(d.count.away).toBe(0);
    d.newHalf();
    expect(d.count.home).toBe(0);
    expect(d.record(p, 'minor').accumulated).toBe(false);
  });

  it('gives yellow for a reckless foul, red for a second yellow, and sends the player off the pitch', () => {
    const { world, d } = setup();
    const p = outfield(world, 'home');
    expect(d.record(p, 'reckless')).toMatchObject({ card: 'yellow', secondYellow: false });
    expect(p.sentOff).toBe(false);
    expect(d.record(p, 'reckless')).toMatchObject({ card: 'red', secondYellow: true });
    expect(p.sentOff).toBe(true);
    expect(Math.abs(p.position.z)).toBeGreaterThan(world.pitch.halfWidth + 10);
    expect(d.playersShort('home')).toBe(1);
  });

  it('gives red straight away for a violent foul, yellow for a third foul by the same player', () => {
    const { world, d } = setup();
    const p = outfield(world, 'away');
    expect(d.record(p, 'violent')).toMatchObject({ card: 'red', secondYellow: false });
    const q = outfield(world, 'home');
    expect([d.record(q, 'minor').card, d.record(q, 'minor').card, d.record(q, 'minor').card]).toEqual([null, null, 'yellow']);
  });

  it('never sends a keeper off', () => {
    const { world, d } = setup();
    const gk = world.home.getGoalkeeper()!;
    expect(d.record(gk, 'violent').card).toBe('yellow');
    expect(d.record(gk, 'reckless').card).toBe('yellow');
    expect(gk.sentOff).toBe(false);
  });

  it('brings the player back after the penalty time of running clock, not while stopped', () => {
    const { world, d } = setup();
    const p = outfield(world, 'home');
    d.record(p, 'violent');
    expect(d.update(cfg.redCardSeconds * 3, false)).toEqual([]);
    expect(d.update(cfg.redCardSeconds - 1, true)).toEqual([]);
    expect(d.secondsLeft('home')).toBeCloseTo(1, 5);
    expect(d.update(1.01, true)).toEqual([p]);
    expect(p.sentOff).toBe(false);
    expect(d.playersShort('home')).toBe(0);
  });

  it('brings the earliest dismissed player back when the other team scores, and not when his own does', () => {
    const { world, d } = setup();
    const p = outfield(world, 'home');
    const q = outfield(world, 'home', 1);
    d.record(p, 'violent');
    d.update(10, true);
    d.record(q, 'violent');
    expect(d.onGoal('home')).toEqual([]);
    expect(d.onGoal('away')).toEqual([p]);
    expect(d.playersShort('home')).toBe(1);
    d.reset();
    expect(q.sentOff).toBe(false);
  });
});

describe('Cards, advantage and sent-off players in a match', () => {
  const stage = (victimX: number, tacklerSpeed: number, owner: 'victim' | 'none' = 'victim') => {
    const rt = cpuMatch(21);
    const { world, coordinator } = rt;
    const tackler = world.player(4);
    const victim = world.player(6);
    for (const p of world.players) {
      p.assignController(new IdleController());
      p.placeAt(p.side === 'home' ? 12 : 9, -8 + p.id, 0);
    }
    tackler.placeAt(victimX - 1.42, 0, 0);
    victim.placeAt(victimX, 0, 0);
    coordinator.stageBall(victimX + 0.42, 0, owner === 'victim' ? victim.id : null);
    const log: Array<[string, unknown]> = [];
    for (const name of ['FoulCalled', 'AdvantagePlayed', 'CardShown'] as const) coordinator.events.on(name, (e: GameEventMap[typeof name]) => log.push([name, e]));
    tackler.startTackle(true, 1, 0, tacklerSpeed, { windup: 0.08, active: 0.38, recover: 0.7 });
    return { rt, tackler, victim, log };
  };

  it('shows a red card for a violent slide from behind, stops play, and the player leaves the pitch', () => {
    const { rt, tackler, log } = stage(-4, 7.6);
    for (let i = 0; i < 80 && !log.some(([n]) => n === 'FoulCalled'); i++) rt.coordinator.step(DT);
    expect(log.map(([n]) => n)).toEqual(['CardShown', 'FoulCalled']);
    expect(log[0]![1]).toMatchObject({ playerId: tackler.id, color: 'red', secondYellow: false });
    expect(tackler.sentOff).toBe(true);
    for (let i = 0; i < 20; i++) rt.coordinator.step(DT);
    const snap = rt.coordinator.snapshot;
    expect(snap.players[tackler.id]!.sentOff).toBe(true);
    expect(snap.fouls.home).toBe(1);
    expect(Math.abs(tackler.position.z)).toBeGreaterThan(20);
  });

  it('plays on when the fouled team keeps a clear ball, then calls the foul back if it loses it', () => {
    const { rt, victim, log } = stage(2, 5.2);
    const { coordinator, world } = rt;
    // Fouled but with the ball and nobody else near: advantage.
    for (let i = 0; i < 80 && !log.length; i++) coordinator.step(DT);
    expect(log.map(([n]) => n)).toContain('AdvantagePlayed');
    expect(coordinator.match.phase).toBe('inPlay');
    expect(log.some(([n]) => n === 'FoulCalled')).toBe(false);
    // The team loses the ball straight away: back to the foul.
    const thief = world.player(3); // the offender's team
    thief.placeAt(victim.position.x + 0.5, victim.position.z, Math.PI);
    coordinator.stageBall(victim.position.x + 0.45, victim.position.z, thief.id);
    for (let i = 0; i < 10; i++) coordinator.step(DT);
    const call = log.find(([n]) => n === 'FoulCalled');
    expect(call?.[1]).toMatchObject({ afterAdvantage: true, restart: 'freeKick' });
    expect(coordinator.match.phase).toBe('freeKick');
  });

  it('lets the advantage run out when the fouled team keeps the ball (foul still counted)', () => {
    const { rt, log } = stage(2, 5.2);
    const { coordinator } = rt;
    for (let i = 0; i < Math.ceil((cfg.advantageSeconds + 1.5) / DT); i++) coordinator.step(DT);
    expect(log.map(([n]) => n)).toContain('AdvantagePlayed');
    expect(log.some(([n]) => n === 'FoulCalled')).toBe(false);
    expect(coordinator.match.phase).toBe('inPlay');
    expect(coordinator.snapshot.fouls.home).toBe(1);
  });

  it('keeps a sent-off player out of the kick-off, passes and restart taker choice', () => {
    const rt = cpuMatch(30);
    const { world, coordinator } = rt;
    const pivot = world.home.getPlayers().find((p) => p.identity.role === 'PIV')!;
    pivot.sendOff(-4, cfg.parkingZ);
    coordinator.restartMatch();
    expect(pivot.sentOff).toBe(true);
    expect(Math.abs(pivot.position.z)).toBeGreaterThan(20);
    expect(coordinator.snapshot.restart.takerId).not.toBe(pivot.id);
    for (let i = 0; i < 600; i++) coordinator.step(DT);
    expect(Math.abs(pivot.position.z)).toBeGreaterThan(20);
    expect(coordinator.snapshot.players[pivot.id]!.sentOff).toBe(true);
  });
});

describe('The user after his own player is sent off', () => {
  it('keeps full control of the player who takes over', () => {
    const m = humanMatch(18);
    const { world, coordinator } = m.runtime;
    const tackler = world.player(coordinator.snapshot.controlledPlayerId ?? 4);
    const victim = world.player(6);
    for (const p of world.players) {
      if (p !== tackler) p.assignController(new IdleController());
      p.placeAt(p.side === 'home' ? 10 : 8, -8 + p.id, 0);
    }
    tackler.placeAt(-5.42, 0, 0);
    victim.placeAt(-4, 0, 0);
    coordinator.stageBall(-3.58, 0, victim.id);
    m.run(DT);
    tackler.drive(7, 0, DT); // at a run: he slides in at the pace he has
    m.input.hold('loftedPass');
    m.run(DT);
    m.input.release('loftedPass');
    for (let i = 0; i < 80; i++) coordinator.step(DT);
    expect(tackler.sentOff).toBe(true);
    const next = coordinator.snapshot.controlledPlayerId!;
    expect(next).not.toBe(tackler.id);
    // Play on (the others back on their own AI) and steer the new player.
    for (const p of world.players) if (!p.isHumanControlled && !p.sentOff) p.restoreDefaultController();
    for (let i = 0; i < 1200 && coordinator.match.phase !== 'inPlay'; i++) coordinator.step(DT);
    const me = world.player(coordinator.snapshot.controlledPlayerId!);
    // With the ball he stays the one: without it, control goes to whoever can get there.
    coordinator.stageBall(me.position.x + 0.4, me.position.z, me.id);
    const x0 = me.position.x;
    m.input.hold('right');
    m.run(1);
    expect(me.position.x - x0).toBeGreaterThan(1.5);
  });
});

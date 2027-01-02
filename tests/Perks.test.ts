import { describe, expect, it } from 'vitest';
import { GEAR_IDS, Gears } from '../src/application/Gear';
import { DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch, type MatchRuntime } from '../src/application/MatchFactory';
import { GoalPay, StyleJudge, Styles, type PayRules, type StyleId, type Tally } from '../src/application/StyleJudge';
import { WorkTally } from '../src/application/WorkTally';
import { EventBus } from '../src/domain/events/EventBus';
import type { TeamSide } from '../src/domain/models/Types';
import { PerkTuning, type PerkId, type Wear } from '../src/domain/rules/Perks';
import { PerkSystem, type PerkSides } from '../src/simulation/PerkSystem';
import { rigLookFor } from '../src/rendering/views/PlayerLooks';
import { TacklingSystem } from '../src/simulation/actions/TacklingSystem';
import { DT } from './support/TestHarness';

const match = (perks?: PerkSides, seed = 5, wear?: readonly Wear[]): MatchRuntime =>
  createMatch({ home: DefaultHomeTeam, away: DefaultHomeTeam, seed, halfDurationSeconds: 60, ...(perks ? { perks } : {}), ...(wear ? { wear: { home: wear } } : {}) });

/** A perk system on its own, with real players and a clock to turn by hand. */
const bench = (home: readonly PerkId[]) => {
  const { world } = match();
  const events = new EventBus();
  const perks = new PerkSystem({ home }, events, (s) => world.team(s).getPlayers(), (id) => world.player(id));
  const shown: string[] = [];
  events.on('PerkTriggered', (e) => shown.push(e.perk));
  const at = (time: number, score = { home: 0, away: 0 }, half = 1, left = 50): void => perks.update(time, { score, half, left });
  at(1);
  return { perks, events, shown, at, p: (id: number) => world.player(id) };
};

describe('What one player wears', () => {
  const nobody: readonly Wear[] = [{}, {}, {}, {}, {}];
  const on = (place: number, w: Wear): Wear[] => nobody.map((x, i) => (i === place ? w : x));
  /** Three quarters of a minute of the same match. */
  const played = (wear?: readonly Wear[]): string => {
    const rt = match(undefined, 5, wear);
    for (let i = 0; i < 45 / DT; i++) rt.coordinator.step(DT);
    return JSON.stringify(rt.coordinator.snapshot.players.map((p) => [p.x, p.z]));
  };

  it('helps him, in everything it is for, and neither a team mate nor an opponent', () => {
    const { world } = match();
    const wear: Wear = { sprint: 1.06, drain: 0.65, shotPace: 1.15, tackleWin: 0.08, tackleResist: 0.1 };
    const perks = new PerkSystem({}, new EventBus(), (s) => world.team(s).getPlayers(), (id) => world.player(id), { home: on(3, wear) });
    const ask = (id: number): number[] => {
      const p = world.player(id);
      return [perks.sprint(p), perks.drain(p), perks.shotPace(p, 5, false), perks.tackleWin(p), perks.tackleResist(p)];
    };
    expect(ask(3)).toEqual([1.06, 0.65, 1.15, 0.08, 0.1]);
    for (const id of [2, 4, 8]) expect(ask(id)).toEqual([1, 1, 1, 0, 0]);
  });

  it('nothing on is the match as it was, and something on is another one', () => {
    expect(played(nobody)).toBe(played());
    expect(played(on(3, Gears.spikes.wear!))).not.toBe(played());
  });

  it('shows on the pitch: boots on a player, gloves on a keeper', () => {
    const [keeper, , , wing] = DefaultHomeTeam.players;
    expect(rigLookFor(DefaultHomeTeam, { ...wing!, boots: Gears.spikes.colour }).boots).toBe(Gears.spikes.colour);
    expect(rigLookFor(DefaultHomeTeam, { ...keeper!, boots: Gears.octopus.colour })).toMatchObject({ gloves: Gears.octopus.colour, boots: rigLookFor(DefaultHomeTeam, keeper!).boots });
    expect(GEAR_IDS.every((id) => Gears[id].price > 0)).toBe(true);
  });
});

describe('Team perks', () => {
  it('without any, a match is exactly what it was', () => {
    const run = (perks?: PerkSides): string => {
      const rt = match(perks);
      for (let i = 0; i < 40 / DT; i++) rt.coordinator.step(DT);
      return JSON.stringify([rt.coordinator.snapshot.ball, rt.coordinator.snapshot.players.map((p) => [p.x, p.z])]);
    };
    expect(run({})).toBe(run());
    expect(run({ home: ['suffocate'] })).not.toBe(run());
  });

  it('a completed one-two helps the man who ran, and only for a while', () => {
    const b = bench(['oneTwo']);
    b.events.publish('PassCompleted', { fromId: 2, toId: 3 });
    b.events.flush();
    b.at(2.5);
    b.events.publish('PassCompleted', { fromId: 3, toId: 2 });
    b.events.flush();
    expect(b.perks.sprint(b.p(2))).toBeCloseTo(PerkTuning.oneTwo.sprint);
    expect(b.perks.shotError(b.p(2), 5, false)).toBeLessThan(1);
    expect(b.perks.sprint(b.p(3))).toBe(1);
    expect(b.shown).toEqual([]); // told on the next delivery
    b.events.flush();
    expect(b.shown).toEqual(['oneTwo']);
    b.at(2.5 + PerkTuning.oneTwo.seconds + 0.1);
    expect(b.perks.sprint(b.p(2))).toBe(1);
  });

  it('four passes in a row find the rhythm, and losing the ball starts the count again', () => {
    const b = bench(['tikiTaka']);
    const pass = (n: number): void => {
      for (let i = 0; i < n; i++) b.events.publish('PassCompleted', { fromId: 1 + (i % 2), toId: 2 - (i % 2) });
      b.events.flush();
    };
    pass(3);
    b.events.publish('PossessionChanged', { ownerId: 7, side: 'away', state: 'controlled' });
    b.events.flush();
    pass(1);
    expect(b.perks.passError(b.p(4))).toBe(1);
    pass(3);
    expect(b.perks.passError(b.p(4))).toBe(PerkTuning.tikiTaka.passError);
  });

  it('the score and the clock switch the comeback and the late show on and off', () => {
    const b = bench(['comeback', 'lateHero']);
    b.at(2, { home: 0, away: 1 });
    expect(b.perks.sprint(b.p(1))).toBeCloseTo(PerkTuning.comeback.sprint);
    b.at(3, { home: 1, away: 1 });
    expect(b.perks.sprint(b.p(1))).toBe(1);
    b.at(4, { home: 1, away: 1 }, 2, 30);
    expect(b.perks.drain(b.p(1))).toBe(0);
    expect(b.perks.sprint(b.p(6))).toBe(1); // not theirs
  });

  it('tackles, saves, tricks, long and first-time shots each have their own', () => {
    const b = bench(['hyena', 'launchPad', 'soloist', 'longShot', 'nonStop']);
    b.events.publish('TackleWon', { tacklerId: 1, victimId: 7, slide: false });
    b.events.publish('TechniqueUsed', { playerId: 4, technique: 'stepOver' });
    b.events.flush();
    expect(b.perks.sprint(b.p(1))).toBeCloseTo(PerkTuning.hyena.sprint);
    expect(b.perks.tackleResist(b.p(4))).toBe(PerkTuning.soloist.tackleResist);
    expect(b.perks.sprint(b.p(3))).toBe(1);
    b.events.publish('ShotSaved', { goalkeeperId: 0, caught: true, speed: 10, diving: false });
    b.events.flush();
    expect(b.perks.sprint(b.p(3))).toBeCloseTo(PerkTuning.launchPad.sprint);
    expect(b.perks.sprint(b.p(1))).toBeLessThanOrEqual(1.2);
    expect(b.perks.shotPace(b.p(2), 12, false)).toBeGreaterThan(1);
    expect(b.perks.shotPace(b.p(2), 5, true)).toBeGreaterThan(1);
    expect(b.perks.shotPace(b.p(2), 5, false)).toBe(1);
  });

  it('a pressing side wins more of its tackles', () => {
    // The same duel over and over. (Counting tackles in whole matches took 256 halves to tell 423 from 310.)
    const won = (perks?: PerkSides): number => {
      const { world, coordinator } = match(perks);
      const tackling = new TacklingSystem(world);
      const man = world.team('away').getPlayers()[3]!;
      const tackler = world.team('home').getPlayers()[1]!;
      let wins = 0;
      coordinator.events.on('TackleWon', () => wins++);
      for (let n = 0; n < 600; n++) {
        for (const p of world.players) p.placeAt(-15, p.id - 5, 0);
        man.placeAt(0, 0, 0);
        tackler.placeAt(1.15, 0, Math.PI);
        world.ball.placeAt(0.5, 0);
        world.possession.loseControl();
        world.possession.gainControl(man.id, 'away', n);
        expect(tackler.startTackle(false, -1, 0, 0, { windup: 0.01, active: 0.2, recover: 0.1 })).toBe(true);
        // Into the part of it where the foot is out.
        while (tackler.action.phase === 'windup') tackler.updateAction(DT);
        tackling.update(tackler, n, DT);
        tackler.cancelAction();
        tackling.update(tackler, n, DT);
        (coordinator as unknown as { sys: { events: { flush(): void } } }).sys.events.flush();
      }
      return wins;
    };
    const plain = won();
    expect(plain).toBeGreaterThan(50);
    expect(won({ home: ['suffocate'] })).toBeGreaterThan(plain + 30);
  });
});

const judge = (rules?: PayRules) => {
  const events = new EventBus();
  const clock = { score: { home: 0, away: 0 }, half: 1, left: 60 };
  let now = 1;
  const heard: Tally[] = [];
  const j = new StyleJudge(events, 'home', (id): TeamSide => (id < 5 ? 'home' : 'away'), () => now, () => clock, rules, (t) => heard.push(t));
  const send: EventBus['publish'] = (type, payload) => {
    events.publish(type, payload);
    events.flush();
  };
  const goal = (score = { home: 1, away: 0 }): Tally => {
    send('GoalScored', { scoringSide: 'home', scorerId: 4, ownGoal: false, score });
    return heard[heard.length - 1]!;
  };
  return { j, send, goal, clock, heard, wait: (s: number) => (now += s) };
};
const ids = (t: Tally): StyleId[] => t.styles.map((s) => s.id);

describe('What a goal pays', () => {
  it('the more passes, the more, up to ten', () => {
    const pays = [0, 3, 10, 14].map((n) => {
      const g = judge();
      for (let i = 0; i < n; i++) g.send('PassCompleted', { fromId: 1 + (i % 3), toId: 1 + ((i + 1) % 3) });
      return g.goal().total;
    });
    expect(pays).toEqual([GoalPay.goal, GoalPay.goal + 30, GoalPay.goal + 100, GoalPay.goal + 100]);
  });

  it('a one-two finished first time multiplies', () => {
    const g = judge();
    g.send('PassCompleted', { fromId: 2, toId: 3 });
    g.send('PassCompleted', { fromId: 3, toId: 2 });
    expect(g.j.prospect!.total).toBe((GoalPay.goal + 20) * Styles.oneTwo.times);
    g.send('BallKicked', { playerId: 2, kind: 'shot', speed: 20, shot: { distance: 6, firstTime: true } });
    const t = g.goal();
    expect(ids(t)).toEqual(['oneTwo', 'nonStop']);
    expect(t.total).toBe((GoalPay.goal + 20) * Styles.oneTwo.times * Styles.nonStop.times);
    expect(g.j.earned).toBe(t.total);
  });

  it('counters, tricks, distance, chasing and late goals count, and old news does not', () => {
    const counter = judge();
    counter.send('TackleWon', { tacklerId: 1, victimId: 6, slide: false });
    expect(ids(counter.goal())).toEqual(['counter']);
    const old = judge();
    old.send('TackleWon', { tacklerId: 1, victimId: 6, slide: false });
    old.wait(20);
    expect(ids(old.goal())).toEqual([]);
    const far = judge();
    far.send('TechniqueUsed', { playerId: 3, technique: 'elastico' });
    far.send('BallKicked', { playerId: 3, kind: 'shot', speed: 25, shot: { distance: 14, firstTime: false } });
    expect(ids(far.goal())).toEqual(['longShot', 'trick']);
    const late = judge();
    Object.assign(late.clock, { half: 2, left: 10 });
    expect(ids(late.goal({ home: 1, away: 1 }))).toEqual(['chase', 'late']);
  });

  it('losing the ball loses it all, and their goals pay nothing', () => {
    const g = judge();
    for (let i = 0; i < 4; i++) g.send('PassCompleted', { fromId: 1 + (i % 3), toId: 1 + ((i + 1) % 3) });
    g.send('PossessionChanged', { ownerId: 8, side: 'away', state: 'controlled' });
    expect(g.j.prospect).toBeNull();
    g.send('GoalScored', { scoringSide: 'away', scorerId: 8, ownGoal: false, score: { home: 0, away: 1 } });
    expect(g.j.earned).toBe(0);
    g.send('GoalScored', { scoringSide: 'home', scorerId: 7, ownGoal: true, score: { home: 1, away: 1 } });
    expect(g.j.earned).toBe(GoalPay.ownGoal);
  });

  it('sponsors change the prices', () => {
    const g = judge({ perGoal: 30, perPass: 15, plus: { oneTwo: 1 }, all: 1.3 });
    g.send('PassCompleted', { fromId: 2, toId: 3 });
    g.send('PassCompleted', { fromId: 3, toId: 2 });
    expect(g.goal().total).toBe(Math.round(((GoalPay.goal + 50) * 3 * 1.3) / 5) * 5 + 30);
  });

  it('a gold chain makes the goals of whoever wears it dearer, and no others', () => {
    const plain = judge().goal().total;
    expect(judge({ perGoal: 0, perPass: 0, plus: {}, all: 1, by: { 4: 1.5 } }).goal().total).toBe(plain * 1.5);
    expect(judge({ perGoal: 0, perPass: 0, plus: {}, all: 1, by: { 3: 1.5 } }).goal().total).toBe(plain);
  });

  it('in a real match every goal of the side is priced, and running is counted', () => {
    const rt = match(undefined, 8);
    const c = rt.coordinator;
    const j = new StyleJudge(c.events, 'home', (id) => rt.world.player(id).side, () => c.simulationTime, () => ({ score: c.match.score, half: c.match.half, left: 60 }));
    const w = new WorkTally('home');
    for (let i = 0; i < 125 / DT && c.match.phase !== 'fullTime'; i++) {
      c.step(DT);
      w.add(c.snapshot, DT);
    }
    expect(j.tallies).toHaveLength(c.match.score.home);
    expect(w.shares).toHaveLength(5);
    expect(Math.max(...w.shares.slice(1))).toBeLessThan(2);
    expect(Math.min(...w.shares.slice(1))).toBeGreaterThan(0.3);
    expect(w.shares[0]).toBeLessThan(w.shares[1]!);
  });
});

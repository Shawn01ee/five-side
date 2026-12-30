import { describe, expect, it } from 'vitest';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch, type MatchRuntime } from '../src/application/MatchFactory';
import { addTraining, drillById, Drills, medalCount, medalFor, NO_TRAINING, readTraining, TrainingDirector, type DrillId } from '../src/application/Training';
import type { PlayerSnapshot } from '../src/domain/models/MatchSnapshot';
import { classicMapper, DT, ScriptedInput } from './support/TestHarness';

/** Steers with the stick straight at a point. */
class Stick extends ScriptedInput {
  private aim: { x: number; y: number } | null = null;
  stick(): { x: number; y: number } | null {
    return this.aim;
  }
  towards(dx: number, dz: number): void {
    const d = Math.hypot(dx, dz) || 1;
    this.aim = { x: dx / d, y: -dz / d };
  }
}

interface Bench {
  readonly rt: MatchRuntime;
  readonly d: TrainingDirector;
  readonly input: Stick;
  readonly finished: () => number | null;
  me(): PlayerSnapshot;
  /** Runs until `seconds` have passed or the drill is over. */
  run(seconds: number, each?: (me: PlayerSnapshot, t: number) => void): void;
}

const bench = (id: DrillId, seed = 5): Bench => {
  const input = new Stick();
  const rt = createMatch({ home: DefaultHomeTeam, away: { ...DefaultAwayTeam, formationId: '1-3' }, human: { side: 'home', input, directionMapper: classicMapper }, seed, halfDurationSeconds: 3600 });
  let score: number | null = null;
  const d = new TrainingDirector(rt, id, (s) => (score = s), seed);
  const me = (): PlayerSnapshot => rt.coordinator.snapshot.players[rt.coordinator.snapshot.controlledPlayerId!]!;
  return {
    rt, d, input, me,
    finished: () => score,
    run(seconds, each) {
      for (let i = 0; i < seconds / DT && score === null; i++) {
        each?.(me(), i * DT);
        rt.coordinator.step(DT);
        d.afterStep(DT);
        input.endStep();
      }
    },
  };
};

describe('Training drills', () => {
  it('put only the players they need on the pitch, with you as one of them', () => {
    for (const drill of Drills) {
      const b = bench(drill.id);
      b.run(0.1);
      const on = b.rt.world.players.filter((p) => !p.sentOff);
      const { cast } = drill;
      const foes = drill.id === 'free' ? 1 : cast.foes.length;
      expect(on.length, drill.id).toBe(1 + cast.mates.length + foes + Number(cast.keeper) + Number(cast.theirKeeper));
      expect(b.rt.world.player(b.me().id).identity.role).toBe(cast.me);
      expect(b.rt.coordinator.match.phase, drill.id).toBe(drill.id === 'penalty' ? 'penalty' : 'inPlay');
    }
  });

  it('dribbling: every lit gate counts, the clock waits for your first move, and the time runs out', () => {
    const b = bench('slalom');
    b.run(1);
    expect(b.d.state.left).toBe(45);
    b.run(60, (me) => {
      const gate = b.d.state.marks[0]!;
      const { ball } = b.rt.coordinator.snapshot;
      if (gate.kind !== 'gate') throw new Error('no gate');
      if (me.hasBall) b.input.towards(gate.x - me.x, gate.z - me.z);
      else b.input.towards(ball.x - me.x, ball.z - me.z);
    });
    expect(b.finished()).toBeGreaterThanOrEqual(drillById('slalom').medals![0]);
  });

  it('penalties: five to take and five to face, in turn, and both count', () => {
    const b = bench('penalty', 23);
    const rounds: string[] = [];
    let since = 0;
    let ran = -1;
    b.run(150, (_, t) => {
      const view = b.rt.coordinator.penaltyView!;
      if (b.d.state.round !== rounds.length) {
        rounds.push(view.role);
        since = t;
        ran = -1;
        b.input.release('shoot', 'left', 'right');
      }
      if (view.struck) return;
      if (view.role === 'taker') {
        // Low toward the right post, at a power that still goes where it is aimed.
        if ((view.spot?.z ?? 0) < 1.15) b.input.hold('right');
        else b.input.release('right');
        if (t - since > 1.4) b.input.release('shoot');
        else if (t - since > 0.8) b.input.hold('shoot');
        return;
      }
      // Watch him run up, and go where his body goes.
      const s = b.rt.coordinator.snapshot;
      const taker = s.players[s.restart.takerId ?? -1];
      if (!taker) return;
      if (ran < 0 && taker.speed > 0.5) ran = t;
      if (ran >= 0 && t - ran > 0.45) b.input.hold(Math.sin(taker.facing) > 0 ? 'right' : 'left', 'shoot');
    });
    expect(rounds).toEqual(['taker', 'keeper', 'taker', 'keeper', 'taker', 'keeper', 'taker', 'keeper', 'taker', 'keeper']);
    expect(b.finished()).toBeGreaterThanOrEqual(drillById('penalty').medals![0]);
  });

  it('shooting: ten balls, three points only for the lit corner', () => {
    const b = bench('shooting', 17);
    const flashes = new Map<number, { text: string; score: number }>();
    b.run(120, (me, t) => {
      b.input.towards(20 - me.x, -me.z);
      if (t % 1.5 < DT) b.input.hold('shoot');
      if (t % 1.5 > 0.35) b.input.release('shoot');
      const { flash, score } = b.d.state;
      if (flash && !flashes.has(flash.id)) flashes.set(flash.id, { text: flash.text, score });
    });
    expect(flashes.size).toBe(10);
    expect(b.d.state.round).toBe(10);
    let before = 0;
    for (const { text, score } of flashes.values()) {
      expect(score - before).toBe(text.includes('+3') ? 3 : text === '+1' ? 1 : 0);
      before = score;
    }
    expect(b.finished()).toBe(before);
  });

  it('a goal does not cost the next ball: it is live as soon as it is put down', () => {
    const b = bench('shooting', 17);
    b.run(0.2);
    b.rt.coordinator.stageBall(19.5, 0, null);
    b.rt.world.ball.kick({ x: 14, y: 0, z: 0 } as never);
    b.run(0.4);
    expect(b.d.state.flash?.text).toBe('+1');
    expect(b.rt.coordinator.match.phase).toBe('goal');
    b.run(1.3);
    expect(b.d.state.round).toBe(2);
    expect(b.rt.coordinator.match.phase).toBe('inPlay');
    // The celebration that was cut short does not come back as a kick-off.
    b.run(3);
    expect(b.d.state.round).toBe(2);
    expect(b.d.state.flash?.id).toBe(1);
  });

  it('defending: standing still wins nothing extra, and eight attacks end it', () => {
    const b = bench('defending');
    b.run(200);
    expect(b.finished()).not.toBeNull();
    expect(b.finished()!).toBeLessThanOrEqual(8);
    expect(b.d.state.round).toBe(8);
  });

  it('passing: the best run counts, and a lost ball starts a new one', () => {
    const b = bench('rondo', 34);
    let highest = 0;
    b.run(80, (me, t) => {
      const s = b.rt.coordinator.snapshot;
      highest = Math.max(highest, b.d.state.streak);
      const mates = s.players.filter((p) => p.side === 'home' && !p.sentOff && p.id !== me.id);
      const room = (p: PlayerSnapshot): number => Math.min(...s.players.filter((o) => o.side === 'away' && !o.sentOff).map((o) => Math.hypot(o.x - p.x, o.z - p.z)));
      const to = me.hasBall ? mates.reduce((a, c) => (room(c) > room(a) ? c : a)) : s.ball;
      b.input.towards(to.x - me.x, to.z - me.z);
      if (me.hasBall && t % 0.4 < DT) b.input.hold('shortPass');
      else b.input.release('shortPass');
    });
    expect(highest).toBeGreaterThan(0);
    expect(b.finished()).toBe(highest);
  });

  it('one on one: a goal is worth a point, and the opponent waits a moment first', () => {
    const b = bench('solo');
    const foe = b.rt.world.players.find((p) => p.side === 'away' && !p.isGoalkeeper && !p.sentOff)!;
    const from = foe.position.x;
    b.run(0.4);
    expect(foe.position.x).toBeCloseTo(from, 1);
    b.rt.coordinator.stageBall(19.5, 0, null);
    b.rt.world.ball.kick({ x: 14, y: 0, z: 0 } as never);
    b.run(1);
    expect(b.d.state.score).toBe(1);
  });

  it('free practice: any number of defenders, the ball back when asked, and no end', () => {
    const b = bench('free');
    b.d.again(3);
    b.run(0.1);
    expect(b.rt.world.players.filter((p) => p.side === 'away' && !p.isGoalkeeper && !p.sentOff)).toHaveLength(3);
    b.d.again(0);
    b.rt.coordinator.stageBall(-15, 5, null);
    b.d.again();
    b.run(0.1);
    expect(b.me().hasBall).toBe(true);
    expect(b.rt.world.players.filter((p) => p.side === 'away' && !p.isGoalkeeper && !p.sentOff)).toHaveLength(0);
    b.run(100);
    expect(b.finished()).toBeNull();
  });
});

describe('Training records', () => {
  it('give a medal from its score on, rising from bronze to gold', () => {
    for (const d of Drills) {
      if (!d.medals) {
        expect(medalFor(d.id, 99)).toBeNull();
        continue;
      }
      const [b, s, g] = d.medals;
      expect(b < s && s < g).toBe(true);
      expect([b - 1, b, s, g, g + 5].map((v) => medalFor(d.id, v))).toEqual([null, 'bronze', 'silver', 'gold', 'gold']);
    }
  });

  it('keep only the best, survive storage, and ignore nonsense', () => {
    let r = addTraining(NO_TRAINING, 'shooting', 7);
    r = addTraining(r, 'shooting', 4);
    r = addTraining(r, 'slalom', 25);
    expect(r.best).toEqual({ shooting: 7, slalom: 25 });
    expect(medalCount(r)).toEqual({ bronze: 1, silver: 0, gold: 1 });
    expect(readTraining(JSON.parse(JSON.stringify(r)))).toEqual(r);
    for (const bad of [null, 3, 'x', {}, { version: 2, best: { solo: 3 } }]) expect(readTraining(bad)).toEqual(NO_TRAINING);
    expect(readTraining({ version: 1, best: { solo: -1, rondo: 2.5, defending: 'a', free: 9, shooting: 8, other: 4 } }).best).toEqual({ shooting: 8 });
  });
});

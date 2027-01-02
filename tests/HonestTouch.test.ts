import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { GameplayConfig } from '../src/config/GameplayConfig';
import type { Player } from '../src/domain/entities/Player';
import { copyMatchSnapshot, createMatchSnapshot } from '../src/domain/models/MatchSnapshot';
import { RigMaterialCache } from '../src/rendering/views/PlayerRig';
import { PlayerView } from '../src/rendering/views/PlayerView';
import { cpuMatch, DT, humanMatch, type HumanMatch } from './support/TestHarness';

const { reach } = GameplayConfig.dribble;

/** Plays a stretch of computer matches, one step at a time. */
const play = (seeds: readonly number[], seconds: number, each: (rt: ReturnType<typeof cpuMatch>, time: number) => void, begin?: (rt: ReturnType<typeof cpuMatch>) => void): void => {
  for (const seed of seeds) {
    const rt = cpuMatch(seed);
    begin?.(rt);
    for (let i = 0; i < seconds / DT; i++) {
      rt.coordinator.step(DT);
      each(rt, rt.coordinator.simulationTime);
    }
  }
};

describe('Nobody draws the ball to him', () => {
  it('it is his when a foot is on it, never when it is only near', () => {
    const from: number[] = [];
    let was: number | null = null;
    play([1, 2, 3], 45, ({ world: { ball, possession, players } }) => {
      const owner = possession.state === 'controlled' ? possession.ownerId : null;
      if (owner !== null && owner !== was && ball.position.y < 0.5) {
        const p = players[owner]!;
        from.push(Math.hypot(ball.position.x - p.position.x, ball.position.z - p.position.z));
      }
      was = possession.state === 'dead' ? possession.ownerId : owner;
    });
    from.sort((a, b) => a - b);
    expect(from.length).toBeGreaterThan(40);
    expect(from[from.length >> 1]!).toBeLessThan(0.56); // it was 0.93 m
    expect(from[Math.floor(from.length * 0.95)]!).toBeLessThan(reach + 0.05); // it was over 1 m
  });

  it('outside the ring round him the ball only rolls, whoever it belongs to', () => {
    let last = { x: 0, z: 0, owner: -1, far: false };
    let steps = 0;
    let bent = 0;
    play([4, 5], 45, ({ world: { ball, possession, players } }) => {
      const owner = possession.state === 'controlled' ? possession.ownerId! : -1;
      const p = owner >= 0 ? players[owner]! : null;
      const far = p !== null && p.action.kind !== 'skill' && ball.position.y < 0.2 && Math.hypot(ball.position.x - p.position.x, ball.position.z - p.position.z) > reach + 0.05;
      if (far && last.far && last.owner === owner) {
        steps++;
        // Rolling takes a few hundredths of a metre per second a step; a hidden hand took up to ten metres per second.
        if (Math.hypot(ball.velocity.x - last.x, ball.velocity.z - last.z) > 0.12) bent++;
      }
      last = { x: ball.velocity.x, z: ball.velocity.z, owner, far };
    });
    expect(steps).toBeGreaterThan(50);
    expect(bent / steps).toBeLessThan(0.03); // what is left: another man's foot, a post, the boards
  });

  it('a ball won in a tackle runs free, past the man, and the tackler goes on after it', () => {
    let won: { id: number; side: string; at: number } | null = null;
    let tackles = 0;
    let atOnce = 0;
    let ours = 0;
    let known = 0;
    play([1, 2, 3, 4, 5, 6, 7, 8], 60, ({ world: { possession, players } }, time) => {
      if (!won) return;
      const { id, side, at } = won;
      const owner = possession.state === 'controlled' ? possession.ownerId : null;
      if (owner === id && time - at < 0.2) atOnce++;
      if (owner !== null && time - at > 0.02) {
        known++;
        if (players[owner]!.side === side) ours++;
        won = null;
      } else if (possession.state === 'dead' || time - at > 2) won = null;
    }, (rt) => {
      won = null;
      rt.coordinator.events.on('TackleWon', ({ tacklerId }) => {
        tackles++;
        won = { id: tacklerId, side: rt.world.players[tacklerId]!.side, at: rt.coordinator.simulationTime };
      });
    });
    expect(tackles).toBeGreaterThan(10);
    expect(atOnce).toBe(0); // half of them used to be back at his feet within 0.03 s
    expect(ours / known).toBeGreaterThan(0.5); // winning it has to be worth it
  });
});

describe('A burst takes it out of him', () => {
  /** The home pivot, alone with the ball in open space and running. */
  const alone = (stamina: number): { m: HumanMatch; me: Player } => {
    const m = humanMatch(31);
    m.input.hold('shortPass');
    m.run(0.02);
    m.input.release('shortPass');
    m.run(0.4);
    const w = m.runtime.world;
    const me = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
    for (const p of w.players) if (p !== me) p.placeAt(-19, -9 + p.id * 2, 0);
    me.placeAt(-8, 0, 0);
    w.ball.placeAt(-7.7, 0);
    w.possession.gainControl(me.id, 'home', m.runtime.coordinator.simulationTime);
    me.recoverStamina(1);
    me.consumeStamina(1 - stamina);
    m.input.hold('right', 'sprint');
    m.run(0.5);
    return { m, me };
  };
  const run = (stamina: number, burst: boolean): { spent: number; top: number; his: boolean } => {
    const { m, me } = alone(stamina);
    const before = me.stamina;
    let top = 0;
    if (burst) m.input.hold('skill');
    m.run(DT);
    if (burst) m.input.release('skill');
    for (let i = 0; i < 0.9 / DT; i++) {
      m.run(DT);
      top = Math.max(top, me.speed);
    }
    return { spent: before - me.stamina, top, his: m.runtime.world.possession.ownerId === me.id };
  };

  it('costs far more than sprinting for as long, and a tired man has less of it', () => {
    const sprint = run(1, false);
    const fresh = run(1, true);
    const tired = run(0.16, true);
    expect(fresh.top).toBeGreaterThan(sprint.top + 1);
    expect(fresh.spent).toBeGreaterThan(sprint.spent * 2.2);
    expect(fresh.his).toBe(true);
    expect(tired.top).toBeLessThan(fresh.top - 0.5);
  });
});

describe('A pass to a man is taken', () => {
  const LOOK = { height: 1.8, skin: 1, hair: 1, hairStyle: 0, jersey: 1, sleeve: 1, shorts: 1, socks: 1, boots: 1, longSleeves: false, number: null };
  /** A pass to the pivot, standing in open space, that comes by this far to his side. `marker`: where an opponent stands, seen from him. */
  const passBy = (aside: number, seed: number, marker?: readonly [number, number]) => {
    const rt = cpuMatch(seed);
    for (let i = 0; i < 3 / DT && rt.coordinator.snapshot.phase !== 'inPlay'; i++) rt.coordinator.step(DT);
    // Whoever kicked off leaves his own kick alone for a moment.
    for (let i = 0; i < 0.4 / DT; i++) rt.coordinator.step(DT);
    const { world } = rt;
    const me = world.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
    const from = world.team('home').getPlayers().find((p) => p.identity.role === 'FIX')!;
    for (const p of world.players) if (p !== me) p.placeAt(-19, -9 + p.id * 2, 0);
    me.placeAt(0, 0, Math.PI);
    if (marker) world.players.find((p) => p.side === 'away' && !p.isGoalkeeper)!.placeAt(marker[0], marker[1], Math.PI);
    world.ball.placeAt(-1.7, aside);
    world.possession.release('pass', from.id, 'home', rt.coordinator.simulationTime, me.id);
    world.ball.kick({ x: 9, y: 0, z: 0 } as never);
    return { rt, me, world };
  };

  it('one that would run past his foot he catches with a leg out, and the foot is drawn on the ball', () => {
    let taken = 0;
    let stretched = 0;
    for (const aside of [0.84, 0.88, 0.92, -0.84, -0.88, -0.92]) {
      const { rt, me, world } = passBy(aside, 3);
      const view = new PlayerView(me.id, LOOK, new RigMaterialCache(), 1);
      const before = createMatchSnapshot(rt.coordinator.snapshot.players.length);
      let caught = -1;
      let nearest = 9;
      let fastest = 0;
      for (let i = 0; i < 0.6 / DT; i++) {
        copyMatchSnapshot(rt.coordinator.snapshot, before);
        rt.coordinator.step(DT);
        view.update(before, rt.coordinator.snapshot, 1, DT, world.ball.position);
        if (caught < 0 && world.possession.ownerId === me.id) caught = Math.hypot(world.ball.position.x - me.position.x, world.ball.position.z - me.position.z);
        if (caught < 0 || Math.hypot(world.ball.position.x - me.position.x, world.ball.position.z - me.position.z) < reach) continue;
        view.rig.root.updateMatrixWorld(true);
        for (const toe of view.rig.toes) {
          const at = toe.getWorldPosition(new Vector3());
          nearest = Math.min(nearest, Math.hypot(at.x - world.ball.position.x, at.z - world.ball.position.z));
        }
        fastest = Math.max(fastest, Math.hypot(world.ball.velocity.x - me.velocity.x, world.ball.velocity.z - me.velocity.z));
      }
      if (world.possession.ownerId === me.id) taken++;
      if (caught < reach) continue;
      stretched++;
      expect(nearest, `${aside}`).toBeLessThan(0.15); // the foot is on it
      expect(fastest).toBeLessThan(2.8); // the pace of a foot dragging it in, not of a ball on a string
    }
    expect(taken).toBeGreaterThanOrEqual(4); // the widest on one side are out of his reach
    expect(stretched).toBeGreaterThanOrEqual(2);
  });

  it('with a man at his back he goes to meet it, and mostly keeps it', () => {
    let kept = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const { rt, me, world } = passBy(0.1, seed, [0.55, 0.15]);
      for (let i = 0; i < 0.35 / DT && world.possession.state !== 'controlled'; i++) rt.coordinator.step(DT);
      if (world.possession.ownerId === me.id) kept++;
    }
    expect(kept).toBeGreaterThan(30);
  });
});

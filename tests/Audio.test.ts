import { describe, expect, it } from 'vitest';
import { crowdTension, cuesForEvent, FootSounds, SnapshotSoundTracker, type Loyalty, type SoundCue } from '../src/audio/SoundCues';
import { CrowdMood, type CrowdView } from '../src/audio/CrowdMood';
import { createMatchSnapshot } from '../src/domain/models/MatchSnapshot';
import { CameraShake } from '../src/rendering/CameraShake';

describe('Sound cues', () => {
  it('hard shots sound harder than soft ones; passes and lobs have their own sounds', () => {
    const soft = cuesForEvent({ name: 'BallKicked', payload: { playerId: 1, kind: 'shot', speed: 15 } })[0]!;
    const hard = cuesForEvent({ name: 'BallKicked', payload: { playerId: 1, kind: 'shot', speed: 28 } })[0]!;
    expect(soft.kind).toBe('shot');
    expect(hard.intensity).toBeGreaterThan(soft.intensity);
    expect(cuesForEvent({ name: 'BallKicked', payload: { playerId: 1, kind: 'pass', speed: 9 } })[0]!.kind).toBe('pass');
    expect(cuesForEvent({ name: 'BallKicked', payload: { playerId: 1, kind: 'chip', speed: 12 } })[0]!.kind).toBe('lob');
  });

  it('whistles like a futsal referee: one blast, two at half time, three at full time', () => {
    const blasts = (cues: SoundCue[]): number => {
      const w = cues.find((c) => c.kind === 'whistle');
      return w && w.kind === 'whistle' ? w.blasts.length : 0;
    };
    const score = { home: 1, away: 0 };
    expect(blasts(cuesForEvent({ name: 'KickOffTaken', payload: { side: 'home' } }))).toBe(1);
    expect(blasts(cuesForEvent({ name: 'HalfTimeReached', payload: { score } }))).toBe(2);
    expect(blasts(cuesForEvent({ name: 'MatchFinished', payload: { score } }))).toBe(3);
    const goal = cuesForEvent({ name: 'GoalScored', payload: { scoringSide: 'home', scorerId: 4, ownGoal: false, score } });
    expect(goal.some((c) => c.kind === 'roar')).toBe(true);
  });

  it('hears ball bounces and the carrier’s dribble touches from snapshots', () => {
    const tracker = new SnapshotSoundTracker();
    const s = createMatchSnapshot(10);
    const out: SoundCue[] = [];
    s.ball.y = 0.4;
    s.ball.vy = -5;
    tracker.update(s, out);
    s.ball.y = 0.12;
    s.ball.vy = 3;
    tracker.update(s, out);
    expect(out.map((c) => c.kind)).toContain('bounce');

    out.length = 0;
    s.ball.vy = 0;
    s.possession.state = 'controlled';
    s.possession.ownerId = 4;
    s.players[4]!.sinceTouch = 0.38;
    tracker.update(s, out);
    s.players[4]!.sinceTouch = 0.01;
    tracker.update(s, out);
    expect(out.map((c) => c.kind)).toEqual(['touch']);
  });

  it('the crowd gets tense when the ball is near a goal', () => {
    const s = createMatchSnapshot(10);
    s.phase = 'inPlay';
    s.ball.x = 0;
    const midfield = crowdTension(s, 20);
    s.ball.x = 18;
    expect(crowdTension(s, 20)).toBeGreaterThan(midfield + 0.3);
  });
});

const home: Loyalty = { ours: 'home', sideOf: (id) => (id < 5 ? 'home' : 'away') };
const kinds = (cues: readonly SoundCue[]): string[] => cues.map((c) => c.kind);

describe('The crowd is on your side', () => {
  const goal = (scoringSide: 'home' | 'away') => cuesForEvent({ name: 'GoalScored', payload: { scoringSide, scorerId: 4, ownGoal: false, score: { home: 1, away: 0 } } }, home);

  it('roars for your goal and groans at theirs', () => {
    expect(kinds(goal('home'))).toContain('roar');
    expect(kinds(goal('home'))).not.toContain('groan');
    const against = goal('away');
    expect(against[0]).toMatchObject({ kind: 'groan', intensity: 1 });
    // Their few fans are heard, far quieter than yours would be.
    expect(against.find((c) => c.kind === 'roar')!.intensity).toBeLessThan(0.3);
  });

  it('claps your keeper’s save, and gasps when theirs stops you', () => {
    const save = (goalkeeperId: number) => kinds(cuesForEvent({ name: 'ShotSaved', payload: { goalkeeperId, caught: false, speed: 20, diving: true } }, home));
    expect(save(0)).toEqual(['parry', 'applause']);
    expect(save(5)).toEqual(['parry', 'ooh']);
  });

  it('cheers a win and not a defeat', () => {
    const end = (score: { home: number; away: number }) => kinds(cuesForEvent({ name: 'MatchFinished', payload: { score } }, home));
    expect(end({ home: 2, away: 1 })).toContain('roar');
    expect(end({ home: 1, away: 2 })).toContain('groan');
    expect(end({ home: 1, away: 1 })).toEqual(['whistle', 'applause']);
  });

  it('only gets up for your own tricks', () => {
    const trick = (playerId: number, technique: 'nutmeg' | 'weakFoot') => cuesForEvent({ name: 'TechniqueUsed', payload: { playerId, technique } }, home);
    expect(kinds(trick(3, 'nutmeg'))).toEqual(['ooh']);
    expect(trick(8, 'nutmeg')).toEqual([]);
    expect(trick(3, 'weakFoot')).toEqual([]);
  });

  it('a card is shown, not whistled a second time', () => {
    const card = cuesForEvent({ name: 'CardShown', payload: { playerId: 7, side: 'away', color: 'yellow', secondYellow: false } }, home);
    expect(kinds(card)).toEqual(['card', 'applause']);
  });

  it('a header does not sound like a boot', () => {
    expect(kinds(cuesForEvent({ name: 'BallKicked', payload: { playerId: 1, kind: 'shot', speed: 14, aerial: 'header' } }))).toEqual(['head']);
  });
});

describe('Boots on the turf', () => {
  /** One player runs in a straight line for a second and puts a foot down `steps` times; returns what was heard of it. */
  const run = (speed: number, id: number, ballX: number, steps = 5): SoundCue[] => {
    const s = createMatchSnapshot(10);
    s.controlledPlayerId = 2;
    s.ball.x = ballX;
    s.players.forEach((p, i) => (p.id = i));
    for (const p of s.players) if (p.id !== 2 && p.id !== id) p.x = 15;
    const p = s.players[id]!;
    p.speed = p.vx = speed;
    const feet = new FootSounds();
    const out: SoundCue[] = [];
    for (let i = 0; i <= 60; i++) {
      s.time = 1 + i / 60;
      p.x = (speed * i) / 60;
      const down = i > 0 && i % Math.round(60 / steps) === 0;
      feet.update(s, s.players.map((q) => (down && q.id === id ? ((i / Math.round(60 / steps)) % 2 === 0 ? 0 : 1) : null)), out);
    }
    return out.filter((c) => c.kind === 'step');
  };

  it('a step is heard when the drawn foot comes down, left and right in turn; none when he walks', () => {
    const heard = run(7, 2, 0);
    expect(heard).toHaveLength(5);
    expect(heard.map((c) => c.foot)).toEqual([1, 0, 1, 0, 1]);
    expect(heard[0]!.intensity).toBeGreaterThan(run(3, 2, 0)[0]!.intensity);
    expect(run(1, 2, 0)).toHaveLength(0);
  });

  it('besides the user\'s man only the one nearest to the ball is heard, and not from across the pitch', () => {
    expect(run(6, 3, 3).length).toBeGreaterThan(0);
    expect(run(6, 3, 3)[0]!.intensity).toBeLessThan(run(6, 2, 3)[0]!.intensity);
    expect(run(6, 3, -18)).toHaveLength(0);
    const s = createMatchSnapshot(10);
    s.controlledPlayerId = 2;
    s.players.forEach((p, i) => Object.assign(p, { id: i, speed: 6, x: i * 0.1 }));
    const feet = new FootSounds();
    const out: SoundCue[] = [];
    feet.update(s, [], out);
    s.time = 1 / 60;
    feet.update(s, s.players.map(() => 0 as const), out);
    expect(out.filter((c) => c.kind === 'step')).toHaveLength(2);
  });

  it('a slide scrapes once', () => {
    const s = createMatchSnapshot(10);
    const feet = new FootSounds();
    const out: SoundCue[] = [];
    for (let i = 0; i < 20; i++) {
      s.time = i / 60;
      s.players[4]!.action = i < 5 ? 'none' : 'slide';
      feet.update(s, [], out);
    }
    expect(out.map((c) => c.kind)).toEqual(['slide']);
  });

  it('a man knocked off his stride is not heard hitting the ground; a keeper landing after a dive is', () => {
    const heard = (action: 'stumble' | 'dive'): string[] => {
      const s = createMatchSnapshot(10);
      const feet = new FootSounds();
      const out: SoundCue[] = [];
      for (let i = 0; i < 40; i++) {
        s.time = i / 60;
        const p = s.players[4]!;
        p.action = i < 5 || i > 30 ? 'none' : action;
        p.actionPhase = i < 20 ? 'active' : 'recover';
        feet.update(s, [], out);
      }
      return out.map((c) => c.kind);
    };
    expect(heard('stumble')).toEqual(['cut']);
    expect(heard('dive')).toEqual(['fall']);
  });
});

describe('Crowd mood', () => {
  const view = (over: Partial<CrowdView> = {}): CrowdView => ({ halfLength: 20, ours: 'home', secondsLeft: 120, penalty: null, ...over });
  const settle = (mood: CrowdMood, s: Parameters<CrowdMood['update']>[0], v: CrowdView, seconds: number) => {
    const out: SoundCue[] = [];
    let scene = { level: 0, heat: 0 };
    for (let i = 0; i < seconds * 60; i++) scene = mood.update(s, v, 1 / 60, out);
    return { ...scene, out };
  };

  it('falls silent before a penalty, and only a heartbeat is left', () => {
    const s = createMatchSnapshot(10);
    s.phase = 'inPlay';
    s.ball.x = 18;
    const mood = new CrowdMood();
    const before = settle(mood, s, view(), 3);
    s.phase = 'penalty';
    const waiting = settle(mood, s, view({ penalty: { charge: 0 } }), 3);
    expect(before.level).toBeGreaterThan(0.7);
    expect(waiting.level).toBeLessThan(0.1);
    expect(new Set(waiting.out.map((c) => c.kind))).toEqual(new Set(['heart']));
    // The heart beats faster as the shot is charged.
    const charged = settle(mood, s, view({ penalty: { charge: 1 } }), 3);
    expect(charged.out.length).toBeGreaterThan(waiting.out.length);
  });

  it('claps its team on at a corner, once, and not for the other side', () => {
    const claps = (side: 'home' | 'away'): number => {
      const s = createMatchSnapshot(10);
      const mood = new CrowdMood();
      s.phase = 'inPlay';
      settle(mood, s, view(), 0.1);
      s.phase = 'corner';
      s.restart.side = side;
      return settle(mood, s, view(), 4).out.filter((c) => c.kind === 'clap').length;
    };
    expect(claps('home')).toBe(10);
    expect(claps('away')).toBe(0);
  });

  it('a close match gets louder at the end', () => {
    const s = createMatchSnapshot(10);
    s.phase = 'inPlay';
    s.half = 2;
    const early = settle(new CrowdMood(), s, view({ secondsLeft: 100 }), 4).level;
    const late = settle(new CrowdMood(), s, view({ secondsLeft: 20 }), 4).level;
    s.score.home = 5;
    const settled = settle(new CrowdMood(), s, view({ secondsLeft: 20 }), 4).level;
    expect(late).toBeGreaterThan(early + 0.1);
    expect(settled).toBeCloseTo(early, 5);
  });
});

describe('Camera shake', () => {
  it('is bounded, scales with trauma squared and dies away', () => {
    const shake = new CameraShake(0.3, 0.02, 2);
    shake.add(1);
    let peak = 0;
    for (let i = 0; i < 30; i++) {
      shake.update(1 / 60);
      peak = Math.max(peak, Math.hypot(shake.offset.x, shake.offset.y, shake.offset.z));
      expect(Math.abs(shake.offset.roll)).toBeLessThanOrEqual(0.02 + 1e-9);
    }
    expect(peak).toBeGreaterThan(0.05);
    expect(peak).toBeLessThanOrEqual(0.3 * Math.sqrt(3));
    for (let i = 0; i < 60; i++) shake.update(1 / 60);
    expect(shake.amount).toBe(0);
    expect(Math.hypot(shake.offset.x, shake.offset.y, shake.offset.z)).toBe(0);
  });

  it('a soft knock shakes far less than a hard one', () => {
    const soft = new CameraShake();
    const hard = new CameraShake();
    soft.add(0.2);
    hard.add(0.8);
    let a = 0;
    let b = 0;
    for (let i = 0; i < 20; i++) {
      soft.update(1 / 60);
      hard.update(1 / 60);
      a = Math.max(a, Math.abs(soft.offset.x) + Math.abs(soft.offset.z));
      b = Math.max(b, Math.abs(hard.offset.x) + Math.abs(hard.offset.z));
    }
    expect(b).toBeGreaterThan(a * 5);
  });
});

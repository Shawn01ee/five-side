import { describe, expect, it } from 'vitest';
import { crowdTension, cuesForEvent, SnapshotSoundTracker, type SoundCue } from '../src/audio/SoundCues';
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

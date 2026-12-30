import { describe, expect, it } from 'vitest';
import type { IGameAudio } from '../src/audio/AudioManager';
import type { CrowdScene } from '../src/audio/CrowdMood';
import { MatchAudio, type MatchAudioScene } from '../src/audio/MatchAudio';
import type { SoundCue } from '../src/audio/SoundCues';
import { EventBus } from '../src/domain/events/EventBus';
import { createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { JsonSlot } from '../src/infrastructure/JsonSlot';
import { loadSound, saveSound } from '../src/infrastructure/SoundSettings';

interface Heard {
  readonly cue: SoundCue;
  readonly pan: number;
  readonly rate: number;
}

const setUp = (): { heard: Heard[]; crowd: Array<CrowdScene & { muffled: boolean }>; events: EventBus; s: MatchSnapshotState; match: MatchAudio; frame: (over?: Partial<MatchAudioScene>) => void } => {
  const heard: Heard[] = [];
  const crowd: Array<CrowdScene & { muffled: boolean }> = [];
  const audio: IGameAudio = {
    muted: false,
    play: (cue, pan = 0, rate = 1) => void heard.push({ cue, pan, rate }),
    setCrowd: (scene, muffled = false) => void crowd.push({ ...scene, muffled }),
    setRain: () => undefined,
    setVolume: () => undefined,
    setCrowdVolume: () => undefined,
    setMuted: () => undefined,
    setMusicLevel: () => undefined,
  };
  const s = createMatchSnapshot(10);
  s.humanSide = 'home';
  for (const p of s.players.slice(5)) p.side = 'away';
  s.phase = 'inPlay';
  const events = new EventBus();
  // A screen 40 m wide.
  const match = new MatchAudio(audio, (x) => x / 20);
  match.bind(events, s);
  const frame = (over: Partial<MatchAudioScene> = {}): void => match.update({ mode: 'playing', snapshot: s, halfLength: 20, secondsLeft: 100, practice: false, penalty: null, ...over }, 1 / 60);
  return { heard, crowd, events, s, match, frame };
};

const strike = (events: EventBus): void => {
  events.publish('BallKicked', { playerId: 1, kind: 'shot', speed: 24 });
  events.publish('ShotSaved', { goalkeeperId: 5, caught: true, speed: 20, diving: true });
  events.flush();
};

describe('Match audio', () => {
  it('a kick is heard where the ball is on the screen, the crowd from everywhere', () => {
    const { heard, events, s, frame } = setUp();
    s.ball.x = 10;
    frame();
    strike(events);
    const pan = Object.fromEntries(heard.map((h) => [h.cue.kind, h.pan]));
    expect(pan).toMatchObject({ shot: 0.5, catch: 0.5, ooh: 0 });
  });

  it('the match behind the menus is silent, and a paused one is behind a wall', () => {
    const { heard, crowd, events, frame } = setUp();
    frame({ mode: 'menu' });
    strike(events);
    expect(heard).toHaveLength(0);
    frame({ mode: 'paused' });
    expect(crowd.map((c) => c.muffled)).toEqual([false, true]);
    expect(crowd[0]!.level).toBeLessThan(0.3);
  });

  it('a drill has a smaller crowd than a match', () => {
    const roar = (practice: boolean): number => {
      const { heard, events, frame } = setUp();
      frame({ practice });
      events.publish('GoalScored', { scoringSide: 'home', scorerId: 4, ownGoal: false, score: { home: 1, away: 0 } });
      events.flush();
      return heard.find((h) => h.cue.kind === 'roar')!.cue.intensity;
    };
    expect(roar(true)).toBeLessThan(roar(false));
  });

  it('a replay plays the ball again at its own speed, without a second roar', () => {
    const { heard, s, match } = setUp();
    const bus = new EventBus();
    match.startReplay(bus, () => s, () => 0.5);
    strike(bus);
    expect(heard.map((h) => [h.cue.kind, h.rate])).toEqual([['shot', 0.5], ['catch', 0.5]]);
    match.endReplay();
    strike(bus);
    expect(heard).toHaveLength(2);
  });
});

describe('Sound settings', () => {
  const store = (text: string | null): JsonSlot => {
    let kept = text;
    return new JsonSlot({ getItem: () => kept, setItem: (_: string, v: string) => void (kept = v) }, 'k');
  };

  it('remembers both volumes, silence included', () => {
    const slot = store(null);
    expect(loadSound(slot)).toEqual({});
    saveSound(slot, { volume: 0.35, crowdVolume: 0 });
    expect(loadSound(slot)).toEqual({ volume: 0.35, crowdVolume: 0 });
  });

  it('ignores damaged values', () => {
    expect(loadSound(store('{"volume":7,"crowd":0.5}'))).toEqual({ crowdVolume: 0.5 });
    expect(loadSound(store('"loud"'))).toEqual({});
    expect(loadSound(store('{oops'))).toEqual({});
  });
});

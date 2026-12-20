import { describe, expect, it } from 'vitest';
import { BARS, BPM, LOOP_STEPS, MusicSequencer, SCALE, STEPS_PER_BAR, STEP_SECONDS, allEvents, eventsAt } from '../src/audio/Music';

const PITCHED = new Set(['bass', 'pad', 'choir', 'pluck', 'lead', 'cowbell']);

const voicesInBars = (from: number, to: number, voice: string): number =>
  allEvents().slice(from * STEPS_PER_BAR, to * STEPS_PER_BAR).flat().filter((e) => e.voice === voice).length;

describe('Music score', () => {
  it('is a 32-bar loop at 148 BPM of about 52 seconds', () => {
    expect(BPM).toBe(148);
    expect(LOOP_STEPS).toBe(BARS * STEPS_PER_BAR);
    expect(LOOP_STEPS * STEP_SECONDS).toBeGreaterThan(50);
    expect(LOOP_STEPS * STEP_SECONDS).toBeLessThan(56);
  });

  it('every pitched note is in E natural minor (including the bass slides)', () => {
    for (const events of allEvents()) {
      for (const e of events) {
        if (!PITCHED.has(e.voice)) continue;
        expect(e.midi).toBeDefined();
        expect(SCALE.has(e.midi! % 12)).toBe(true);
        if (e.glideTo !== undefined) expect(SCALE.has(e.glideTo % 12)).toBe(true);
      }
    }
  });

  it('every event has a sensible length and gain', () => {
    for (const events of allEvents()) {
      for (const e of events) {
        expect(e.len).toBeGreaterThanOrEqual(1);
        expect(e.gain).toBeGreaterThan(0);
        expect(e.gain).toBeLessThanOrEqual(1);
      }
    }
  });

  it('is built like a highlight edit: quiet intro, build, drop, break, final drop', () => {
    expect(voicesInBars(0, 4, 'kick')).toBe(0); // intro: no drums
    expect(voicesInBars(4, 8, 'kick')).toBeGreaterThan(0); // build: half-time kick
    expect(voicesInBars(4, 8, 'cowbell')).toBe(0);
    expect(voicesInBars(8, 16, 'cowbell')).toBeGreaterThan(20); // the hook of the first drop
    expect(voicesInBars(8, 16, 'bass')).toBeGreaterThan(20);
    expect(voicesInBars(16, 20, 'kick')).toBe(0); // break: drums out…
    expect(voicesInBars(16, 20, 'pluck')).toBeGreaterThan(20); // …plucked arpeggio
    expect(voicesInBars(20, 32, 'kick')).toBeGreaterThan(voicesInBars(8, 16, 'kick')); // final drop is longer
  });

  it('the brass hook is only in the break (quietly) and the final drop', () => {
    expect(voicesInBars(0, 16, 'lead')).toBe(0);
    expect(voicesInBars(16, 20, 'lead')).toBeGreaterThan(0);
    expect(voicesInBars(20, 32, 'lead')).toBeGreaterThan(voicesInBars(16, 20, 'lead'));
  });

  it('has a riser and an impact leading into each part', () => {
    const bars = (voice: string): number[] => {
      const found: number[] = [];
      allEvents().forEach((events, i) => {
        if (events.some((e) => e.voice === voice)) found.push(Math.floor(i / STEPS_PER_BAR));
      });
      return found;
    };
    expect(bars('riser')).toEqual([3, 7, 19]);
    expect(bars('impact')).toEqual([0, 8, 16, 20]);
  });

  it('the 808 follows the chords Em, C, G, D and slides toward the next root', () => {
    const bassAt = (bar: number): number => eventsAt(bar * STEPS_PER_BAR).find((e) => e.voice === 'bass')!.midi! % 12;
    expect([8, 9, 10, 11].map(bassAt)).toEqual([4, 0, 7, 2]);
    const slide = eventsAt(8 * STEPS_PER_BAR + 10).find((e) => e.voice === 'bass')!;
    expect(slide.glideTo).toBeDefined();
    expect(Math.abs(slide.glideTo! - slide.midi!)).toBeLessThanOrEqual(7);
  });

  it('wraps around the loop and accepts any step number', () => {
    expect(eventsAt(LOOP_STEPS)).toEqual(eventsAt(0));
    expect(eventsAt(-LOOP_STEPS + 5)).toEqual(eventsAt(5));
  });
});

describe('Music sequencer (no gaps)', () => {
  const START = 0.1;
  /** Runs the sequencer on a ticking clock and returns the global step number (n) of every scheduled event. */
  const run = (seconds: number, tickEvery: number, ahead = 1.6): number[] => {
    const seq = new MusicSequencer();
    seq.start(0, START);
    const seen: number[] = [];
    for (let now = 0; now <= seconds; now += tickEvery) {
      seq.advance(now, ahead, (_e, time, step) => {
        const n = (time - START) / STEP_SECONDS;
        expect(Math.abs(n - Math.round(n))).toBeLessThan(1e-6); // on the grid, no drift
        expect(step).toBe(Math.round(n) % LOOP_STEPS); // and the right place in the loop
        seen.push(Math.round(n));
      });
    }
    return seen;
  };

  /** Every step on the grid that has notes is scheduled, each exactly once. */
  const expectComplete = (seen: number[], seconds: number): void => {
    const counts = new Map<number, number>();
    for (const n of seen) counts.set(n, (counts.get(n) ?? 0) + 1);
    const last = Math.floor((seconds - START) / STEP_SECONDS);
    for (let n = 0; n <= last; n++) {
      const events = eventsAt(n % LOOP_STEPS).length;
      expect(counts.get(n) ?? 0).toBe(events);
    }
  };

  it('schedules every step exactly once, on a steady grid, round and round the loop', () => {
    const seen = run(120, 0.2);
    expect(Math.max(...seen)).toBeGreaterThan(LOOP_STEPS * 2 - 1); // went round the loop twice
    expectComplete(seen, 120);
  });

  it('stays continuous with a slow timer (a tick only every second)', () => {
    expectComplete(run(60, 1.0), 60);
  });

  it('after a long stall it resumes on the same grid instead of bursting through the missed steps', () => {
    const seq = new MusicSequencer();
    seq.start(0, 0.1);
    let count = 0;
    seq.advance(0, 1.6, () => count++);
    const before = count;
    // Nothing runs for 30 s, then the timer fires again.
    const times: number[] = [];
    const steps: number[] = [];
    seq.advance(30, 1.6, (_e, time, step) => {
      times.push(time);
      steps.push(step);
    });
    expect(times.length).toBeGreaterThan(0);
    expect(Math.min(...times)).toBeGreaterThan(29.5); // nothing is scheduled in the past
    expect(count).toBe(before);
    // Still aligned to the original grid: step index = elapsed steps mod loop.
    const first = Math.min(...times);
    const expected = Math.round((first - 0.1) / STEP_SECONDS) % LOOP_STEPS;
    expect(steps[times.indexOf(first)]).toBe(expected);
    expect(((first - 0.1) / STEP_SECONDS) % 1).toBeCloseTo(0, 5);
  });

  it('does nothing before it is started', () => {
    const seq = new MusicSequencer();
    let n = 0;
    seq.advance(5, 1, () => n++);
    expect(n).toBe(0);
    expect(seq.isStarted).toBe(false);
  });
});

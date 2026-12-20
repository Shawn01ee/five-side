import { describe, expect, it } from 'vitest';
import { BARS, BPM, LOOP_STEPS, MusicSequencer, SCALE, STEPS_PER_BAR, STEP_SECONDS, allEvents, eventsAt } from '../src/audio/Music';

const PITCHED = new Set(['bass', 'pad', 'stab', 'arp', 'lead']);

describe('Music score', () => {
  it('is a 16-bar loop at 124 BPM of about half a minute', () => {
    expect(BPM).toBe(124);
    expect(LOOP_STEPS).toBe(BARS * STEPS_PER_BAR);
    expect(LOOP_STEPS * STEP_SECONDS).toBeGreaterThan(30);
    expect(LOOP_STEPS * STEP_SECONDS).toBeLessThan(36);
  });

  it('every pitched note is in A natural minor', () => {
    for (const events of allEvents()) {
      for (const e of events) {
        if (!PITCHED.has(e.voice)) continue;
        expect(e.midi).toBeDefined();
        expect(SCALE.has(e.midi! % 12)).toBe(true);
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

  it('builds: a sparse intro, then four on the floor, and the hook only in the second half', () => {
    const kicks = (bar: number): number => allEvents().slice(bar * 16, bar * 16 + 16).flat().filter((e) => e.voice === 'kick').length;
    expect(kicks(0)).toBe(2);
    expect(kicks(2)).toBe(4);
    expect(kicks(12)).toBe(4);
    const leadBars = new Set<number>();
    allEvents().forEach((events, i) => {
      if (events.some((e) => e.voice === 'lead')) leadBars.add(Math.floor(i / 16));
    });
    expect([...leadBars].sort((a, b) => a - b)).toEqual([8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it('the bass follows the chords Am, F, C, G', () => {
    const rootAt = (bar: number): number => eventsAt(bar * 16).find((e) => e.voice === 'bass')!.midi! % 12;
    expect([1, 2, 3, 4].map(rootAt)).toEqual([5, 0, 7, 9]); // F, C, G, A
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
    const seen = run(100, 0.2);
    expect(Math.max(...seen)).toBeGreaterThan(LOOP_STEPS * 2); // went round the loop more than twice
    expectComplete(seen, 100);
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

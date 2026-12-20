import { describe, expect, it } from 'vitest';
import { TUTORIAL_STEPS, TutorialDirector, type TutorialInfo, type TutorialView } from '../src/application/Tutorial';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

class RecordingView implements TutorialView {
  last: TutorialInfo | null = null;
  hidden = false;
  show(info: TutorialInfo): void {
    this.last = info;
    this.hidden = false;
  }
  hide(): void {
    this.hidden = true;
  }
}

const setUp = (): { m: HumanMatch; d: TutorialDirector; view: RecordingView; finished: () => number; tick: (seconds: number) => void; goTo: (i: number) => void } => {
  const m = humanMatch(7, 3600);
  const view = new RecordingView();
  let finished = 0;
  const d = new TutorialDirector(m.runtime, m.input, view, () => finished++);
  const tick = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      m.runtime.coordinator.step(DT);
      d.afterStep(DT); // before the input edges are cleared, as the game does
      m.input.endStep();
    }
  };
  const goTo = (i: number): void => {
    while (d.stepIndex < i) d.skip();
    tick(0.1);
  };
  return { m, d, view, finished: () => finished, tick, goTo };
};

describe('Prologue tutorial', () => {
  it('starts with the kick-off and moves on once the kick-off pass is taken', () => {
    const { m, d, view, tick } = setUp();
    expect(view.last).toMatchObject({ index: 0, title: '킥오프', done: false });
    m.input.hold('shortPass');
    tick(0.05);
    m.input.release('shortPass');
    tick(0.6);
    expect(view.last?.done).toBe(true);
    tick(1.5);
    expect(d.stepIndex).toBe(1);
    expect(view.last?.title).toBe('움직이기');
  });

  it('keeps the ball live in open play for the next lesson', () => {
    const { m, tick, goTo } = setUp();
    goTo(1);
    expect(m.runtime.coordinator.match.phase).toBe('inPlay');
    tick(1);
    expect(m.runtime.coordinator.match.phase).toBe('inPlay');
  });

  it('judges movement from the distance actually walked', () => {
    const { m, d, view, tick, goTo } = setUp();
    goTo(1);
    tick(0.5);
    expect(view.last!.progress).toBeLessThan(0.2); // standing still is no progress
    m.input.hold('right');
    let sawDone = false;
    for (let i = 0; i < 120 * 4 && d.stepIndex === 1; i++) {
      tick(DT);
      sawDone ||= view.last!.done;
    }
    m.input.release('right');
    expect(sawDone).toBe(true);
    expect(d.stepIndex).toBe(2);
  });

  it('the dribble lesson starts with the ball under his control, and the opponents stand still', () => {
    const { m, tick, goTo } = setUp();
    goTo(3);
    const snap = (): ReturnType<typeof m.runtime.coordinator.snapshot.players.slice> => m.runtime.coordinator.snapshot.players.slice();
    const before = snap().map((p) => [p.x, p.z]);
    expect(m.runtime.coordinator.snapshot.possession.ownerId).toBe(m.runtime.coordinator.snapshot.controlledPlayerId);
    tick(2.5);
    const after = snap();
    for (const p of after) {
      if (p.id === m.runtime.coordinator.snapshot.controlledPlayerId) continue;
      expect(Math.hypot(p.x - before[p.id]![0]!, p.z - before[p.id]![1]!)).toBeLessThan(0.3);
    }
  });

  it('dribbling progress counts distance carried with the ball', () => {
    const { m, view, tick, goTo } = setUp();
    goTo(3);
    m.input.hold('right');
    tick(2);
    expect(view.last!.progress).toBeGreaterThan(0.3);
    expect(m.runtime.coordinator.snapshot.possession.state).toBe('controlled');
  });

  it('the shot lesson completes when the player strikes a shot', () => {
    const { m, d, view, tick, goTo } = setUp();
    goTo(7);
    expect(view.last?.title).toBe('슛');
    m.input.hold('shoot');
    tick(0.35);
    m.input.release('shoot');
    tick(0.6);
    expect(view.last?.done).toBe(true);
    tick(1.5);
    expect(d.stepIndex).toBe(8);
  });

  it('the volley and header lesson tosses the ball up and completes on the strike', () => {
    const { m, d, view, tick, goTo } = setUp();
    goTo(9);
    expect(view.last?.title).toBe('발리와 헤더');
    tick(0.25);
    expect(m.runtime.world.ball.position.y).toBeGreaterThan(0.6); // hanging in the air in front of him
    m.input.hold('shoot');
    tick(DT);
    m.input.release('shoot');
    tick(0.6);
    expect(view.last?.done).toBe(true);
    tick(1.5);
    expect(d.stepIndex).toBe(10);
  });

  it('a lesson is staged again with a notice when the ball goes out of play', () => {
    const { m, view, tick, goTo } = setUp();
    goTo(7);
    const w = m.runtime.world;
    w.ball.placeAt(w.pitch.boardsHalfLength - 0.1, 0);
    w.ball.kick({ x: 12, y: 0, z: 0 } as never);
    tick(4);
    expect(m.runtime.coordinator.match.phase).toBe('inPlay');
    expect(m.runtime.coordinator.snapshot.possession.ownerId).toBe(m.runtime.coordinator.snapshot.controlledPlayerId);
    expect(view.last?.index).toBe(7);
  });

  it('a ball left lying somewhere useless is set up again after a moment, with a notice', () => {
    const { m, view, tick, goTo } = setUp();
    goTo(3);
    m.runtime.coordinator.stageBall(6, 7, null); // the ball rolled away from the lesson
    tick(1);
    expect(m.runtime.coordinator.snapshot.possession.state).not.toBe('controlled');
    tick(2);
    expect(view.last?.notice).toBe('다시 해 볼까요?');
    expect(m.runtime.coordinator.snapshot.possession.ownerId).toBe(m.runtime.coordinator.snapshot.controlledPlayerId);
    expect(view.last?.index).toBe(3);
  });

  it('skipping walks through every lesson, and Enter on the last page starts the match once', () => {
    const { d, view, finished, goTo } = setUp();
    goTo(TUTORIAL_STEPS.length - 1);
    expect(view.last?.last).toBe(true);
    d.skip();
    d.skip();
    expect(finished()).toBe(1);
    expect(d.isFinished).toBe(true);
  });

  it('dispose hides the panel', () => {
    const { d, view } = setUp();
    d.dispose();
    expect(view.hidden).toBe(true);
  });

  it('every lesson has a title, text and key hints', () => {
    for (const s of TUTORIAL_STEPS) {
      expect(s.title.length).toBeGreaterThanOrEqual(1);
      expect(s.body.length).toBeGreaterThan(10);
      expect(s.keys.length).toBeGreaterThan(0);
    }
  });
});

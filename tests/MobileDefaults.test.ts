import { describe, expect, it } from 'vitest';
import { defaultGraphicsSettings, QualityPresets } from '../src/config/GraphicsConfig';
import { AudioManager } from '../src/audio/AudioManager';

describe('Phones and tablets', () => {
  it('start on the light graphics preset, PCs on high', () => {
    expect(defaultGraphicsSettings(true).quality).toBe('low');
    expect(defaultGraphicsSettings().quality).toBe('high');
    expect(QualityPresets.low.maxInternalHeight).toBeLessThan(QualityPresets.high.maxInternalHeight);
  });

  it('unlock audio on touchend and click as well as pointerdown, and keep trying until it runs', () => {
    const added: string[] = [];
    let resumes = 0;
    /** Any Web Audio node: every property is another callable no-op node. */
    const node = (): unknown => new Proxy(function () {}, { get: (_t, k) => (k === 'getChannelData' ? () => new Float32Array(8) : node()), apply: () => node(), set: () => true });
    class FakeCtx {
      state = 'suspended';
      sampleRate = 44100;
      currentTime = 0;
      destination = node();
      constructor() {
        return new Proxy(this, {
          get: (t, k: string) => (k in t ? (t as never)[k] : k === 'resume' ? () => { resumes++; return Promise.resolve(); } : k === 'suspend' ? () => Promise.resolve() : () => node()),
        });
      }
    }
    const win = {
      AudioContext: FakeCtx,
      navigator: { audioSession: { type: 'auto' } },
      document: { addEventListener() {}, hidden: false },
      addEventListener: (type: string) => added.push(type),
    } as unknown as Window;
    const audio = new AudioManager(win);
    expect(added).toEqual(expect.arrayContaining(['keydown', 'pointerdown', 'touchstart', 'touchend', 'pointerup', 'click']));
    // A gesture creates the context and asks it to run; the silent-switch workaround is set.
    (audio as unknown as { unlock: () => void }).unlock();
    expect(resumes).toBeGreaterThanOrEqual(1);
    expect((win.navigator as unknown as { audioSession: { type: string } }).audioSession.type).toBe('playback');
    // Still not running: the next gesture asks again.
    const before = resumes;
    (audio as unknown as { unlock: () => void }).unlock();
    expect(resumes).toBeGreaterThan(before);
  });
});

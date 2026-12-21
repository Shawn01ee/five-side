import { describe, expect, it } from 'vitest';
import { InputManager, type SystemCommand } from '../src/infrastructure/InputManager';

type Listener = (e: unknown) => void;

/** A stand-in for `window` that records listeners so tests can dispatch key events. */
class FakeWindow {
  private readonly listeners = new Map<string, Listener[]>();
  addEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  key(type: 'keydown' | 'keyup', code: string, repeat = false): void {
    const event = { code, repeat, target: null, preventDefault: () => undefined };
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  blur(): void {
    for (const fn of this.listeners.get('blur') ?? []) fn({});
  }
}

const setup = (): { win: FakeWindow; input: InputManager } => {
  const win = new FakeWindow();
  return { win, input: new InputManager(win as unknown as Window) };
};

describe('InputManager', () => {
  it('delivers a press to exactly one simulation step', () => {
    const { win, input } = setup();
    win.key('keydown', 'KeyS');
    input.beginStep();
    expect(input.wasPressed('shortPass')).toBe(true);
    expect(input.isHeld('shortPass')).toBe(true);
    input.beginStep();
    expect(input.wasPressed('shortPass')).toBe(false);
    expect(input.isHeld('shortPass')).toBe(true);
    win.key('keyup', 'KeyS');
    input.beginStep();
    expect(input.wasReleased('shortPass')).toBe(true);
    expect(input.isHeld('shortPass')).toBe(false);
  });

  it('keeps a quick tap that happens between two steps', () => {
    const { win, input } = setup();
    win.key('keydown', 'KeyD');
    win.key('keyup', 'KeyD');
    input.beginStep();
    expect(input.wasPressed('shoot')).toBe(true);
    expect(input.wasReleased('shoot')).toBe(true);
  });

  it('ignores keyboard auto-repeat', () => {
    const { win, input } = setup();
    win.key('keydown', 'KeyW');
    input.beginStep();
    win.key('keydown', 'KeyW', true);
    win.key('keydown', 'KeyW', true);
    input.beginStep();
    expect(input.wasPressed('throughPass')).toBe(false);
  });

  it('releases everything when the window loses focus', () => {
    const { win, input } = setup();
    win.key('keydown', 'ArrowLeft');
    win.key('keydown', 'KeyE');
    input.beginStep();
    win.blur();
    input.beginStep();
    expect(input.isHeld('left')).toBe(false);
    expect(input.wasReleased('sprint')).toBe(true);
  });

  it('supports remapping and routes system keys separately', () => {
    const { win, input } = setup();
    const system: SystemCommand[] = [];
    input.onSystem((c) => system.push(c));
    input.setBindings({ ...{ up: ['KeyI'], down: ['KeyK'], left: ['KeyJ'], right: ['KeyL'] }, sprint: ['KeyE'], precise: ['KeyC'], shortPass: ['KeyS'], throughPass: ['KeyW'], loftedPass: ['KeyA'], shoot: ['KeyD'], teammate: ['KeyQ'], modifier: ['KeyZ'], skill: ['ShiftLeft'], trick: ['KeyX'] });
    win.key('keydown', 'KeyL');
    win.key('keydown', 'Escape');
    win.key('keydown', 'Tab');
    win.key('keyup', 'Tab');
    input.beginStep();
    expect(input.isHeld('right')).toBe(true);
    expect(system).toEqual(['pause', 'tacticalOn', 'tacticalOff']);
  });

  it('ignores gameplay keys while disabled (menus)', () => {
    const { win, input } = setup();
    input.enabled = false;
    win.key('keydown', 'KeyS');
    input.beginStep();
    expect(input.wasPressed('shortPass')).toBe(false);
  });
});

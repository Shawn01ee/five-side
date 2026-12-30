import { describe, expect, it } from 'vitest';
import { InputManager, type SystemCommand } from '../src/infrastructure/InputManager';
import { bindingOf, PadPress, TOUCH_PAD, type TouchContext } from '../src/presentation/TouchPad';

const setup = () => {
  const input = new InputManager(new EventTarget() as Window);
  const commands: SystemCommand[] = [];
  input.onSystem((command) => commands.push(command));
  const press = (context: TouchContext, label: string) => {
    const binding = bindingOf(TOUCH_PAD.find((slot) => slot[context]?.label === label)!, context);
    return new PadPress(input, binding, 100, 100, 20);
  };
  return { input, commands, press };
};

describe('four-button touch pad', () => {
  it('keeps exactly four distinct, labelled actions in every context', () => {
    expect(TOUCH_PAD).toHaveLength(4);
    for (const context of ['attack', 'defend', 'keeper'] as const) {
      const labels = TOUCH_PAD.map((slot) => slot[context].label);
      expect(new Set(labels.filter(Boolean)).size).toBe(4);
    }
  });

  it('leaves one button in a penalty: shoot from the spot, dive on the line', () => {
    for (const [context, label] of [['spot', '슛'], ['dive', '다이빙']] as const) {
      const shown = TOUCH_PAD.filter((slot) => slot[context]);
      expect(shown.map((slot) => slot[context]!.label)).toEqual([label]);
      expect(shown[0]!.cls).toBe('b-shoot');
      const { input, press } = setup();
      const held = press(context, label);
      input.beginStep();
      expect(input.isHeld('shoot')).toBe(true);
      held.end(false);
      input.beginStep();
      expect(input.isHeld('shoot')).toBe(false);
    }
  });

  it('passes on contact while the other thumb steers', () => {
    const { input, press } = setup();
    input.setStick(1, 0);
    const pass = press('attack', '패스');
    input.beginStep();
    expect(input.wasPressed('shortPass')).toBe(true);
    expect(input.stick()?.x).toBe(1);
    pass.end(false);
    input.beginStep();
    expect(input.wasPressed('shortPass')).toBe(false);
    expect(input.wasReleased('shortPass')).toBe(true);
  });

  it.each([
    ['attack', '스루', -32, 'throughPass'],
    ['defend', '태클', 32, 'shoot'],
  ] as const)('distinguishes taps, flicks and cancellations on %s %s', (context, label, dy, action) => {
    const { input, press } = setup();
    const tap = press(context, label);
    tap.move(102, 105);
    tap.end(false);
    input.beginStep();
    expect(input.wasPressed(action)).toBe(true);
    expect(input.wasPressed('loftedPass')).toBe(false);
    const flick = press(context, label);
    flick.move(100, 100 + dy);
    flick.move(100, 100);
    flick.end(false);
    input.beginStep();
    expect(input.wasPressed(action)).toBe(false);
    expect(input.wasPressed('loftedPass')).toBe(true);
    press(context, label).end(true);
    input.beginStep();
    expect(input.wasPressed(action)).toBe(false);
    expect(input.wasPressed('loftedPass')).toBe(false);
  });

  it('changes a held dash to skill or control, never leaving sprint held', () => {
    const { input, press } = setup();
    const dash = press('attack', '대시');
    expect(input.isHeld('sprint')).toBe(true);
    dash.move(63, 100);
    expect(input.isHeld('sprint')).toBe(false);
    expect(input.isHeld('precise')).toBe(true);
    dash.end(true);
    expect(input.isHeld('precise')).toBe(false);
    const skill = press('attack', '대시');
    skill.move(100, 65);
    expect(input.isHeld('skill')).toBe(true);
    skill.end(false);
    expect(input.isHeld('skill')).toBe(false);
  });

  it('keeps a sprint across possession changes without carrying over the old gestures', () => {
    const { input, press } = setup();
    const dash = press('attack', '대시');
    const slot = TOUCH_PAD.find((s) => s.attack.action === 'sprint')!;
    expect(dash.continueSprint(slot.defend)).toBe(true);
    dash.move(100, 60);
    expect(input.isHeld('skill')).toBe(false);
    expect(input.isHeld('sprint')).toBe(true);
    expect(dash.continueSprint(slot.keeper)).toBe(false);
    dash.end(true);
    expect(input.isHeld('sprint')).toBe(false);
  });

  it('preserves shot charge and applies the curl only on the release step', () => {
    const { input, press } = setup();
    const shot = press('attack', '슛');
    input.beginStep();
    shot.move(102, 66);
    input.beginStep();
    expect(input.isHeld('shoot')).toBe(true);
    expect(input.wasReleased('shoot')).toBe(false);
    shot.end(false);
    input.beginStep();
    expect(input.wasReleased('shoot')).toBe(true);
    expect(input.isHeld('modifier')).toBe(true);
    input.beginStep();
    expect(input.isHeld('modifier')).toBe(false);
  });

  it('releases keeper rush and the temporary wide view when interrupted', () => {
    const { input, commands, press } = setup();
    const mark = press('defend', '견제');
    expect(input.isHeld('precise')).toBe(true);
    mark.move(99, 65);
    expect(input.isHeld('throughPass')).toBe(true);
    expect(input.isHeld('precise')).toBe(false);
    mark.end(true);
    expect(input.isHeld('throughPass')).toBe(false);
    press('keeper', '시야').end(true);
    expect(commands).toEqual(['tacticalOn', 'tacticalOff']);
  });
});

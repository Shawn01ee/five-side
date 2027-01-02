import type { GraphicsSettings } from '../config/GraphicsConfig';
import type { JsonSlot } from './JsonSlot';

export const CONTROL_KEY = 'five-side.control';

/** Whether control follows the ball, as the user left it last time (nothing if he never touched it). */
export const loadControl = (slot: JsonSlot): Partial<Pick<GraphicsSettings, 'followBall'>> => {
  const raw = slot.read() as { followBall?: unknown } | null;
  return typeof raw?.followBall === 'boolean' ? { followBall: raw.followBall } : {};
};

export const saveControl = (slot: JsonSlot, { followBall }: Pick<GraphicsSettings, 'followBall'>): boolean => slot.write({ followBall });

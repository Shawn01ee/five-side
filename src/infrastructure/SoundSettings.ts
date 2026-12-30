import type { GraphicsSettings } from '../config/GraphicsConfig';
import type { JsonSlot } from './JsonSlot';

export const SOUND_KEY = 'five-side.sound';

type Volumes = Pick<GraphicsSettings, 'volume' | 'crowdVolume'>;

const level = (v: unknown): number | null => (typeof v === 'number' && v >= 0 && v <= 1 ? v : null);

/** The volumes the user left last time (whatever is missing or damaged is left out). */
export const loadSound = (slot: JsonSlot): Partial<Volumes> => {
  const raw = slot.read() as { volume?: unknown; crowd?: unknown } | null;
  const volume = level(raw?.volume);
  const crowdVolume = level(raw?.crowd);
  return { ...(volume !== null ? { volume } : {}), ...(crowdVolume !== null ? { crowdVolume } : {}) };
};

export const saveSound = (slot: JsonSlot, { volume, crowdVolume }: Volumes): boolean => slot.write({ volume, crowd: crowdVolume });

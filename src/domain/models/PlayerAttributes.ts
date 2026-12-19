import { rating01 } from '../math/Vec';

export interface AttributeValues {
  readonly pac: number;
  readonly sho: number;
  readonly pas: number;
  readonly dri: number;
  readonly def: number;
  readonly sta: number;
  /** Goalkeeper-only ratings. Outfield players keep low defaults. */
  readonly ref: number;
  readonly han: number;
  readonly pos: number;
}

export type AttributePresetId = 'balanced' | 'playmaker' | 'finisher' | 'dribbler' | 'defender' | 'speedster' | 'goalkeeper';

/**
 * Play-style presets. The baseline is "maxed" (what the user found plays like a real
 * player); each style keeps 99 in its speciality and gives a little elsewhere.
 */
const PRESETS: Record<AttributePresetId, AttributeValues> = {
  balanced: { pac: 95, sho: 95, pas: 95, dri: 95, def: 93, sta: 90, ref: 30, han: 30, pos: 30 },
  playmaker: { pac: 92, sho: 90, pas: 99, dri: 97, def: 88, sta: 92, ref: 30, han: 30, pos: 30 },
  finisher: { pac: 95, sho: 99, pas: 90, dri: 95, def: 82, sta: 88, ref: 30, han: 30, pos: 30 },
  dribbler: { pac: 97, sho: 90, pas: 92, dri: 99, def: 82, sta: 90, ref: 30, han: 30, pos: 30 },
  defender: { pac: 92, sho: 85, pas: 92, dri: 88, def: 99, sta: 95, ref: 30, han: 30, pos: 30 },
  speedster: { pac: 99, sho: 90, pas: 90, dri: 95, def: 84, sta: 90, ref: 30, han: 30, pos: 30 },
  goalkeeper: { pac: 80, sho: 70, pas: 88, dri: 75, def: 80, sta: 90, ref: 97, han: 96, pos: 97 },
};

/**
 * Player ratings (1–99). Immutable; simulation systems read normalised values through
 * the accessors below instead of hard-coding rating maths in many places.
 */
export class PlayerAttributes implements AttributeValues {
  readonly pac: number;
  readonly sho: number;
  readonly pas: number;
  readonly dri: number;
  readonly def: number;
  readonly sta: number;
  readonly ref: number;
  readonly han: number;
  readonly pos: number;

  constructor(values: AttributeValues) {
    this.pac = clampRating(values.pac);
    this.sho = clampRating(values.sho);
    this.pas = clampRating(values.pas);
    this.dri = clampRating(values.dri);
    this.def = clampRating(values.def);
    this.sta = clampRating(values.sta);
    this.ref = clampRating(values.ref);
    this.han = clampRating(values.han);
    this.pos = clampRating(values.pos);
  }

  static preset(id: AttributePresetId, variation: Partial<AttributeValues> = {}): PlayerAttributes {
    return new PlayerAttributes({ ...PRESETS[id], ...variation });
  }

  get pace01(): number {
    return rating01(this.pac);
  }
  get shooting01(): number {
    return rating01(this.sho);
  }
  get passing01(): number {
    return rating01(this.pas);
  }
  get dribbling01(): number {
    return rating01(this.dri);
  }
  get defending01(): number {
    return rating01(this.def);
  }
  get stamina01(): number {
    return rating01(this.sta);
  }
  get reflexes01(): number {
    return rating01(this.ref);
  }
  get handling01(): number {
    return rating01(this.han);
  }
  get positioning01(): number {
    return rating01(this.pos);
  }
}

const clampRating = (v: number): number => (Number.isFinite(v) ? Math.round(Math.min(99, Math.max(1, v))) : 50);

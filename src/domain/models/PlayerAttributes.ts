import { rating01 } from '../math/Vec';

export interface AttributeValues {
  readonly pac: number;
  readonly sho: number;
  readonly pas: number;
  readonly dri: number;
  readonly def: number;
  readonly sta: number;
  /** Change of direction and turning. */
  readonly agi: number;
  /** Composure: keeps passes and shots clean under pressure. */
  readonly cmp: number;
  /** First touch: how hard a pass can be killed, and how cleanly. */
  readonly ftc: number;
  /** Weak foot: accuracy when striking with the other foot. */
  readonly wkf: number;
  /** Reaction: how quickly the player reads changes in play (AI perception). */
  readonly rea: number;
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
  balanced: { pac: 95, sho: 95, pas: 95, dri: 95, def: 93, sta: 90, agi: 94, cmp: 92, ftc: 95, wkf: 80, rea: 92, ref: 30, han: 30, pos: 30 },
  playmaker: { pac: 92, sho: 90, pas: 99, dri: 97, def: 88, sta: 92, agi: 95, cmp: 97, ftc: 98, wkf: 88, rea: 93, ref: 30, han: 30, pos: 30 },
  finisher: { pac: 95, sho: 99, pas: 90, dri: 95, def: 82, sta: 88, agi: 92, cmp: 98, ftc: 93, wkf: 85, rea: 92, ref: 30, han: 30, pos: 30 },
  dribbler: { pac: 97, sho: 90, pas: 92, dri: 99, def: 82, sta: 90, agi: 99, cmp: 90, ftc: 97, wkf: 82, rea: 94, ref: 30, han: 30, pos: 30 },
  defender: { pac: 92, sho: 85, pas: 92, dri: 88, def: 99, sta: 95, agi: 88, cmp: 94, ftc: 88, wkf: 78, rea: 97, ref: 30, han: 30, pos: 30 },
  speedster: { pac: 99, sho: 90, pas: 90, dri: 95, def: 84, sta: 90, agi: 97, cmp: 86, ftc: 90, wkf: 78, rea: 93, ref: 30, han: 30, pos: 30 },
  goalkeeper: { pac: 80, sho: 70, pas: 88, dri: 75, def: 80, sta: 90, agi: 85, cmp: 90, ftc: 80, wkf: 70, rea: 90, ref: 97, han: 96, pos: 97 },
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
  readonly agi: number;
  readonly cmp: number;
  readonly ftc: number;
  readonly wkf: number;
  readonly rea: number;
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
    this.agi = clampRating(values.agi);
    this.cmp = clampRating(values.cmp);
    this.ftc = clampRating(values.ftc);
    this.wkf = clampRating(values.wkf);
    this.rea = clampRating(values.rea);
    this.ref = clampRating(values.ref);
    this.han = clampRating(values.han);
    this.pos = clampRating(values.pos);
  }

  static preset(id: AttributePresetId, variation: Partial<AttributeValues> = {}): PlayerAttributes {
    return new PlayerAttributes({ ...PRESETS[id], ...variation });
  }

  /** Raw preset values, for rosters and the editor. */
  static presetValues(id: AttributePresetId): AttributeValues {
    return { ...PRESETS[id] };
  }

  /** A plain copy of every rating, for serialisation (no getters). */
  toValues(): AttributeValues {
    return {
      pac: this.pac, sho: this.sho, pas: this.pas, dri: this.dri, def: this.def, sta: this.sta,
      agi: this.agi, cmp: this.cmp, ftc: this.ftc, wkf: this.wkf, rea: this.rea,
      ref: this.ref, han: this.han, pos: this.pos,
    };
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
  get agility01(): number {
    return rating01(this.agi);
  }
  get composure01(): number {
    return rating01(this.cmp);
  }
  get firstTouch01(): number {
    return rating01(this.ftc);
  }
  get weakFoot01(): number {
    return rating01(this.wkf);
  }
  get reaction01(): number {
    return rating01(this.rea);
  }
  /**
   * How much of the usual pressure penalty this player suffers: 1.6x at composure 1,
   * 0.8x at 99 (the old flat penalty sits at about composure 50).
   */
  get pressureFactor(): number {
    return 1.6 - 0.8 * this.composure01;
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

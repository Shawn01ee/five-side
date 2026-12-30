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

type Knot = readonly [number, number];
const along = (knots: readonly Knot[], v: number): number => {
  let i = 1;
  while (i < knots.length - 1 && v > knots[i]![0]) i++;
  const [x0, y0] = knots[i - 1]!;
  const [x1, y1] = knots[i]!;
  return y0 + ((y1 - y0) * Math.min(Math.max(v, knots[0]![0]) - x0, x1 - x0)) / (x1 - x0);
};

/**
 * Two scales. The rosters in the code are written on the first one, where good players all sit
 * between 90 and 99. What a player has, what is shown and what bonuses add to is the second one:
 * a local is in the sixties, a legend's best rating is 94, and the way to 99 is left to team
 * colours, relics and training.
 */
const RATING_OF: readonly Knot[] = [[1, 1], [30, 30], [60, 42], [70, 50], [80, 60], [85, 65], [90, 72], [93, 78], [95, 83], [97, 88], [99, 94]];
/** How good a rating is on the pitch, on the first scale. About the way back for good players; below them it falls off faster, so that a tier is felt and not only read. */
const WORTH: readonly Knot[] = [[1, 1], [30, 30], [42, 60], [50, 70], [60, 79], [65, 83.5], [72, 86.5], [78, 90], [83, 94], [88, 97], [94, 98.8], [99, 99]];

/** From the scale rosters are written on (and used to be saved on) to the one players have. */
export const toRating = (written: number): number => Math.round(along(RATING_OF, written));
export const toRatings = <T extends Partial<AttributeValues>>(written: T): T =>
  Object.fromEntries(Object.entries(written).map(([k, v]) => [k, typeof v === 'number' ? toRating(v) : v])) as T;
/** 0 to 1: what a rating is worth on the pitch. */
export const ability01 = (rating: number): number => rating01(along(WORTH, rating));

/**
 * Play-style presets, as written (see RATING_OF). The baseline is "maxed" (what the user found plays like a real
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

  /** `variation` is on the scale the presets are written on. */
  static preset(id: AttributePresetId, variation: Partial<AttributeValues> = {}): PlayerAttributes {
    return new PlayerAttributes(toRatings({ ...PRESETS[id], ...variation }));
  }

  /** The ratings of a preset, for repairs and the editor. */
  static presetValues(id: AttributePresetId): AttributeValues {
    return toRatings(PRESETS[id]);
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
    return ability01(this.pac);
  }
  get shooting01(): number {
    return ability01(this.sho);
  }
  get passing01(): number {
    return ability01(this.pas);
  }
  get dribbling01(): number {
    return ability01(this.dri);
  }
  get defending01(): number {
    return ability01(this.def);
  }
  get stamina01(): number {
    return ability01(this.sta);
  }
  get agility01(): number {
    return ability01(this.agi);
  }
  get composure01(): number {
    return ability01(this.cmp);
  }
  get firstTouch01(): number {
    return ability01(this.ftc);
  }
  get weakFoot01(): number {
    return ability01(this.wkf);
  }
  get reaction01(): number {
    return ability01(this.rea);
  }
  /**
   * How much of the usual pressure penalty this player suffers: 1.6x at composure 1,
   * 0.8x at 99 (the old flat penalty sits at about composure 50).
   */
  get pressureFactor(): number {
    return 1.6 - 0.8 * this.composure01;
  }
  get reflexes01(): number {
    return ability01(this.ref);
  }
  get handling01(): number {
    return ability01(this.han);
  }
  get positioning01(): number {
    return ability01(this.pos);
  }
}

const clampRating = (v: number): number => (Number.isFinite(v) ? Math.round(Math.min(99, Math.max(1, v))) : 50);

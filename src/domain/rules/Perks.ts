import { tr } from '../../i18n/Language';

/**
 * Something a whole team can do, beyond its ratings: an advertising board of the rogue run or a boss's
 * speciality. Most wait for something to happen on the pitch and then help for a few seconds.
 */
export type PerkId =
  | 'oneTwo' | 'tikiTaka' | 'comeback' | 'nonStop' | 'hyena' | 'launchPad' | 'lateHero' | 'soloist' | 'longShot' | 'daredevil'
  | 'suffocate' | 'ironHands';

/** What one player brings onto the pitch by himself, all match long: factors (nothing said: 1) and additions to a chance (0). */
export interface Wear {
  readonly sprint?: number;
  /** × the stamina a sprint costs. */
  readonly drain?: number;
  readonly shotPace?: number;
  readonly tackleWin?: number;
  readonly tackleResist?: number;
}

/** What the match shows when a perk comes into play. */
export const PERK_NAMES: Readonly<Record<PerkId, string>> = {
  oneTwo: tr('원투 스프링', 'One-two spring'),
  tikiTaka: tr('티키타카 리듬', 'Tiki-taka rhythm'),
  comeback: tr('역전 본능', 'Comeback instinct'),
  nonStop: tr('논스톱 본드', 'Non-stop glue'),
  hyena: tr('하이에나', 'Hyena'),
  launchPad: tr('발사대', 'Launch pad'),
  lateHero: tr('극장골 티켓', 'Late-goal ticket'),
  soloist: tr('개인기 본능', 'Soloist'),
  longShot: tr('중거리 로켓', 'Long-range rocket'),
  daredevil: tr('유리 대포', 'Glass cannon'),
  suffocate: tr('질식 압박', 'Suffocating press'),
  ironHands: tr('거미손', 'Spider hands'),
};

export const PerkTuning = {
  /** A returned pass within this long is a one-two (s), and what the man who ran gets for how long. */
  oneTwoWindow: 3.5,
  oneTwo: { seconds: 3, sprint: 1.12, shotError: 0.55 },
  /** Completed passes in a row before the rhythm is there, and how long it lasts. */
  tikiTakaPasses: 4,
  tikiTaka: { seconds: 5, passError: 0.5, shotError: 0.5, shotPace: 1.12 },
  /** While behind. */
  comeback: { sprint: 1.05, shotError: 0.7, shotPace: 1.1 },
  /** Shots struck first time. */
  nonStop: { shotError: 0.45, shotPace: 1.12 },
  /** After winning a tackle. */
  hyena: { seconds: 3, sprint: 1.13, passError: 0.5 },
  /** After a save by your keeper, for the whole team. */
  launchPad: { seconds: 4, sprint: 1.11, passError: 0.6 },
  /** From this long before the end of the second half, and in extra time. */
  lateHeroSeconds: 40,
  lateHero: { sprint: 1.06, shotError: 0.55, drain: 0 },
  /** After a trick with the ball. */
  soloist: { seconds: 2.5, sprint: 1.08, tackleResist: 0.28 },
  /** Shots from further out than this (m). */
  longShotFrom: 9,
  longShot: { shotError: 0.6, shotPace: 1.2 },
  /** Always on, for better and for worse. */
  daredevil: { shotError: 0.6, shotPace: 1.18, tackleResist: -0.1 },
  suffocate: { tackleWin: 0.13, sprint: 1.04 },
  /** × the keeper's reaction delay. */
  ironHands: 0.72,
} as const;

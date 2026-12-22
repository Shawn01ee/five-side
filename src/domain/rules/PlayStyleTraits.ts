import type { AttributePresetId } from '../models/PlayerAttributes';

/** A play style as the simulation sees it: 'custom' (hand-edited ratings) has no trait. */
export type PlayStyleId = AttributePresetId | 'custom';

/**
 * What a play style does on top of its ratings: one signature trait each. Factors are
 * multipliers (1 = none) or additions to a probability.
 */
export interface StyleTrait {
  /** Shown in the team editor. */
  readonly name: string;
  readonly summary: string;
  /** × the aim error of his passes. */
  readonly passError: number;
  /** × the aim error of his shots. */
  readonly shotError: number;
  /** + his chance to win a tackle (as the tackler). */
  readonly tackleWin: number;
  /** − the chance an opponent wins the ball from him. */
  readonly tackleResist: number;
  /** × his sprint speed. */
  readonly sprint: number;
  /** × the keeper's reaction delay (below 1 = quicker). */
  readonly keeperReaction: number;
}

const NONE: Omit<StyleTrait, 'name' | 'summary'> = { passError: 1, shotError: 1, tackleWin: 0, tackleResist: 0, sprint: 1, keeperReaction: 1 };

export const StyleTraits: Readonly<Record<PlayStyleId, StyleTrait>> = {
  balanced: { ...NONE, name: '올라운더', summary: '약점이 없고, 어떤 유형과도 호흡이 맞습니다(콤비 효과 절반).' },
  playmaker: { ...NONE, name: '시야', summary: '패스 오차 25% 감소. 공격수에게 주는 패스는 더 정확합니다.', passError: 0.75 },
  finisher: { ...NONE, name: '냉정한 마무리', summary: '슛 오차 18% 감소.', shotError: 0.82 },
  dribbler: { ...NONE, name: '밀착 드리블', summary: '그에게서 공을 뺏기가 8%p 어렵습니다.', tackleResist: 0.08 },
  defender: { ...NONE, name: '철벽', summary: '태클 성공 +8%p. 골키퍼와 함께 뛰면 키퍼가 8% 빨리 반응합니다.', tackleWin: 0.08 },
  speedster: { ...NONE, name: '폭발적 질주', summary: '전력 질주 속도 +3%.', sprint: 1.03 },
  goalkeeper: { ...NONE, name: '스위퍼 키퍼', summary: '', keeperReaction: 1 },
  custom: { ...NONE, name: '커스텀', summary: '능력치만 적용됩니다.' },
};

export const traitOf = (style: PlayStyleId | null | undefined): StyleTrait => StyleTraits[style ?? 'custom'] ?? StyleTraits.custom;

/**
 * Synergy of a pass between two play styles: × the passer's aim error. The playmaker finds
 * the finisher and the speedster (balls in behind), the dribbler lays off to the finisher,
 * the defender builds out to the playmaker. An all-rounder gets half of any bonus.
 */
const LINKS: ReadonlyArray<readonly [PlayStyleId, PlayStyleId, number, string]> = [
  ['playmaker', 'finisher', 0.85, '플레이메이커 → 피니셔'],
  ['playmaker', 'speedster', 0.88, '플레이메이커 → 스피드스터'],
  ['dribbler', 'finisher', 0.9, '드리블러 → 피니셔'],
  ['defender', 'playmaker', 0.9, '수비수 → 플레이메이커'],
  ['speedster', 'finisher', 0.92, '스피드스터 → 피니셔'],
];

export interface PassSynergy {
  readonly factor: number;
  readonly label: string;
}

export const passSynergy = (from: PlayStyleId | null | undefined, to: PlayStyleId | null | undefined): PassSynergy | null => {
  if (!from || !to) return null;
  const link = LINKS.find(([a, b]) => (a === from || from === 'balanced') && (b === to || to === 'balanced') && !(from === 'balanced' && to === 'balanced'));
  if (!link) return null;
  const full = from !== 'balanced' && to !== 'balanced';
  return { factor: full ? link[2] : 1 - (1 - link[2]) * 0.5, label: link[3] };
};

/** The keeper reacts quicker with a defender (철벽) in front of him. */
export const KEEPER_DEFENDER_SYNERGY = 0.92;

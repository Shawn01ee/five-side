import type { AttributePresetId } from '../models/PlayerAttributes';
import { tr } from '../../i18n/Language';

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
  /** How he moves when a team-mate has the ball (`MovementStyles`). Shown in the team editor. */
  readonly movement: string;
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

const NONE: Omit<StyleTrait, 'name' | 'summary' | 'movement'> = { passError: 1, shotError: 1, tackleWin: 0, tackleResist: 0, sprint: 1, keeperReaction: 1 };

export const StyleTraits: Readonly<Record<PlayStyleId, StyleTrait>> = {
  balanced: { ...NONE, name: tr('올라운더', 'All-rounder'), movement: tr('상황에 맞춰 여러 방향으로 고르게 뜁니다.', 'Mixes every kind of run as the play asks for it.'), summary: tr('약점이 없고, 어떤 유형과도 호흡이 맞습니다(콤비 효과 절반).', 'No weakness, and works with any type (half the combo bonus).') },
  playmaker: { ...NONE, name: tr('시야', 'Vision'), movement: tr('수비 라인 사이로 내려와 받고, 주고 나면 바로 다시 뜁니다.', 'Drops between the lines to feet, and moves again right after every pass.'), summary: tr('패스 오차 25% 감소. 공격수에게 주는 패스는 더 정확합니다.', '25% less pass error. Passes to attackers are even more accurate.'), passError: 0.75 },
  finisher: { ...NONE, name: tr('냉정한 마무리', 'Cool finisher'), movement: tr('대각선으로 파고들거나, 내려오는 척하다 돌아 들어갑니다.', 'Cuts across the defenders, or comes short and spins in behind.'), summary: tr('슛 오차 18% 감소.', '18% less shot error.'), shotError: 0.82 },
  dribbler: { ...NONE, name: tr('밀착 드리블', 'Tight dribbling'), movement: tr('넓게 서서 받고, 안쪽으로 파고들거나 자리를 바꿉니다.', 'Waits wide for the ball, then cuts inside or swaps lanes.'), summary: tr('그에게서 공을 뺏기가 8%p 어렵습니다.', 'Tackles against them are 8 points harder.'), tackleResist: 0.08 },
  defender: { ...NONE, name: tr('철벽', 'Brick wall'), movement: tr('뒤를 지키다가 가끔 바깥으로 오버래핑합니다.', 'Holds the back, and now and then overlaps on the outside.'), summary: tr('태클 성공 +8%p. 골키퍼와 함께 뛰면 키퍼가 8% 빨리 반응합니다.', 'Tackles +8 points. With them in front, the keeper reacts 8% quicker.'), tackleWin: 0.08 },
  speedster: { ...NONE, name: tr('폭발적 질주', 'Explosive pace'), movement: tr('뒷공간으로 길게 뛰고, 바깥으로 돌아 나갑니다.', 'Runs long into the space behind and round the outside.'), summary: tr('전력 질주 속도 +3%.', 'Top sprint speed +3%.'), sprint: 1.03 },
  goalkeeper: { ...NONE, name: tr('스위퍼 키퍼', 'Sweeper keeper'), movement: '', summary: '', keeperReaction: 1 },
  custom: { ...NONE, name: tr('커스텀', 'Custom'), movement: tr('포지션에 맞춰 움직입니다.', 'Moves the way his position usually does.'), summary: tr('능력치만 적용됩니다.', 'Only the stats apply.') },
};

export const traitOf = (style: PlayStyleId | null | undefined): StyleTrait => StyleTraits[style ?? 'custom'] ?? StyleTraits.custom;

/**
 * Synergy of a pass between two play styles: × the passer's aim error. The playmaker finds
 * the finisher and the speedster (balls in behind), the dribbler lays off to the finisher,
 * the defender builds out to the playmaker. An all-rounder gets half of any bonus.
 */
const LINKS: ReadonlyArray<readonly [PlayStyleId, PlayStyleId, number, string]> = [
  ['playmaker', 'finisher', 0.85, tr('플레이메이커 → 피니셔', 'Playmaker → Finisher')],
  ['playmaker', 'speedster', 0.88, tr('플레이메이커 → 스피드스터', 'Playmaker → Speedster')],
  ['dribbler', 'finisher', 0.9, tr('드리블러 → 피니셔', 'Dribbler → Finisher')],
  ['defender', 'playmaker', 0.9, tr('수비수 → 플레이메이커', 'Defender → Playmaker')],
  ['speedster', 'finisher', 0.92, tr('스피드스터 → 피니셔', 'Speedster → Finisher')],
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

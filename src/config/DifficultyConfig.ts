import { tr } from '../i18n/Language';

/**
 * Difficulty: how sharp the CPU opponents are, and how much help the user's own player
 * gets. It never changes the teams' ratings or the physics; it scales how fast each side
 * reads the game, the CPU's decisions and tackles, and the aim error of passes and shots.
 * Semi-pro is the game as tuned before difficulty existed (every factor 1).
 */
export type DifficultyId = 'beginner' | 'amateur' | 'semiPro' | 'pro';

export interface DifficultyProfile {
  /** Shown on the setup screen. */
  readonly label: string;
  readonly name: string;
  readonly summary: string;
  /** × the CPU's reaction delays (outfield reading of the play, keeper reading of shots). */
  readonly cpuReaction: number;
  /**
   * × the same delays for the user's own keeper and AI teammates. Never slower than the CPU's:
   * a harder level comes from better opponents, not from a keeper who saves less than theirs.
   */
  readonly mateReaction: number;
  /** × the time between the CPU carrier's decisions. */
  readonly cpuThinking: number;
  /** × the chance a CPU defender goes in for a standing tackle when in range. */
  readonly cpuTackle: number;
  /** × the CPU's wait between tackle attempts. */
  readonly cpuTackleCooldown: number;
  /** Added to the chance a CPU defender bites on a feint. */
  readonly cpuFeintBite: number;
  /** × how often a CPU carrier tries a trick in a 1v1 (0 = never). */
  readonly cpuTricks: number;
  /** × the aim error of CPU passes and shots (above 1 = less accurate). */
  readonly cpuAccuracy: number;
  /** × the aim error of the user's own passes and shots (below 1 = more accurate). */
  readonly humanAccuracy: number;
}

export const DIFFICULTY_ORDER: readonly DifficultyId[] = ['beginner', 'amateur', 'semiPro', 'pro'];

export const DEFAULT_DIFFICULTY: DifficultyId = 'semiPro';

export const Difficulty: Readonly<Record<DifficultyId, DifficultyProfile>> = {
  beginner: {
    label: 'BEGINNER',
    name: tr('입문', 'Beginner'),
    summary: tr('CPU가 늦게 반응하고 태클을 아낍니다. 내 패스·슛이 더 정확합니다.', 'The CPU reacts late and holds back tackles. Your passes and shots are more accurate.'),
    cpuReaction: 1.9,
    mateReaction: 1,
    cpuThinking: 1.7,
    cpuTackle: 0.6,
    cpuTackleCooldown: 1.6,
    cpuFeintBite: 0.15,
    cpuTricks: 0,
    cpuAccuracy: 1.5,
    humanAccuracy: 0.65,
  },
  amateur: {
    label: 'AMATEUR',
    name: tr('아마추어', 'Amateur'),
    summary: tr('CPU가 조금 느리고 덜 정확합니다. 내 패스·슛을 조금 도와줍니다.', 'The CPU is a bit slower and less accurate. A little help on your passes and shots.'),
    cpuReaction: 1.35,
    mateReaction: 1,
    cpuThinking: 1.3,
    cpuTackle: 0.85,
    cpuTackleCooldown: 1.2,
    cpuFeintBite: 0.07,
    cpuTricks: 0.5,
    cpuAccuracy: 1.2,
    humanAccuracy: 0.85,
  },
  semiPro: {
    label: 'SEMI-PRO',
    name: tr('세미프로', 'Semi-pro'),
    summary: tr('기본. 양 팀이 같은 조건으로 뜁니다.', 'Default. Both sides play on equal terms.'),
    cpuReaction: 1,
    mateReaction: 1,
    cpuThinking: 1,
    cpuTackle: 1,
    cpuTackleCooldown: 1,
    cpuFeintBite: 0,
    cpuTricks: 1,
    cpuAccuracy: 1,
    humanAccuracy: 1,
  },
  pro: {
    label: 'PRO',
    name: tr('프로', 'Pro'),
    summary: tr('양 팀 모두 빨리 반응합니다. CPU는 더 빨리 판단하고, 페인트에 잘 안 속고, 더 정확합니다.', 'Both teams react fast. The CPU also decides faster, is harder to fool with feints, and is more accurate.'),
    cpuReaction: 0.6,
    mateReaction: 0.6,
    cpuThinking: 0.7,
    cpuTackle: 1,
    cpuTackleCooldown: 1,
    cpuFeintBite: -0.1,
    cpuTricks: 1.4,
    cpuAccuracy: 0.85,
    humanAccuracy: 1,
  },
};

export const isDifficultyId = (v: unknown): v is DifficultyId => typeof v === 'string' && (DIFFICULTY_ORDER as readonly string[]).includes(v);

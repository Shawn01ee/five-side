import type { PlayStyleId } from '../../domain/rules/PlayStyleTraits';
import type { PlayerRole } from '../../domain/models/Types';
import type { TacticsOverride } from './TacticTuning';

/**
 * The runs a team-mate can make off the ball:
 *   behind     straight into the space behind their last line
 *   diagonal   across the defenders, from the wing to the middle or from the middle to the wing
 *   checkSpin  a step toward the ball to draw the marker, then turn and go
 *   overlap    round the outside of the carrier, from behind him
 *   underlap   past the carrier on the inside
 *   pocket     into the gap in front of their last line, to feet
 *   swap       two attackers change lanes, one going long and the other coming short
 *   giveGo     he has just passed: past his man for the return
 *   arrive     the ball is near their goal: to a post, or to the edge of the area for the cut-back
 */
export type RunKind = 'behind' | 'diagonal' | 'checkSpin' | 'overlap' | 'underlap' | 'pocket' | 'swap' | 'giveGo' | 'arrive';

/** How a play style moves when somebody else has the ball. */
export interface MovementStyle {
  /** How much he likes each run (0 = never). `giveGo` is the chance that he goes after a pass. */
  readonly runs: Readonly<Record<RunKind, number>>;
  /** Preferred distance from the carrier when he offers himself (m). */
  readonly idealPass: number;
  /** Added to the weights of a support spot: further forward, nearer their goal, nearer the touchline. */
  readonly progress: number;
  readonly threat: number;
  readonly wide: number;
  /** × how strongly he is tied to his place in the formation. */
  readonly tie: number;
  /** An ala with this style keeps at least this share of the half width while the team builds up. */
  readonly holdWidth: number;
}

const EVEN: MovementStyle = {
  runs: { behind: 0.6, diagonal: 0.7, checkSpin: 0.6, overlap: 0.6, underlap: 0.6, pocket: 0.6, swap: 0.3, giveGo: 0.5, arrive: 0.9 },
  idealPass: 8, progress: 0, threat: 0, wide: 0, tie: 1, holdWidth: 0.4,
};

const STYLES: Readonly<Record<Exclude<PlayStyleId, 'custom'>, MovementStyle>> = {
  balanced: EVEN,
  // Comes looking for the ball between the lines, and always moves after giving it.
  playmaker: {
    runs: { behind: 0.15, diagonal: 0.5, checkSpin: 0.55, overlap: 0.2, underlap: 0.6, pocket: 1.1, swap: 0.5, giveGo: 0.8, arrive: 0.7 },
    idealPass: 6, progress: -0.1, threat: 0, wide: -0.25, tie: 0.6, holdWidth: 0.12,
  },
  // Lives off the shoulder of the last man: across him, or short and then behind him.
  finisher: {
    runs: { behind: 0.4, diagonal: 1.1, checkSpin: 1.1, overlap: 0.1, underlap: 0.3, pocket: 0.5, swap: 0.25, giveGo: 0.5, arrive: 1.4 },
    idealPass: 8, progress: 0.1, threat: 0.35, wide: -0.1, tie: 0.9, holdWidth: 0.3,
  },
  // Waits wide for the ball to feet and a man to beat; when he goes, he cuts inside.
  dribbler: {
    runs: { behind: 0.2, diagonal: 0.8, checkSpin: 0.6, overlap: 0.3, underlap: 0.9, pocket: 0.5, swap: 0.5, giveGo: 0.6, arrive: 0.9 },
    idealPass: 9, progress: 0, threat: 0, wide: 0.45, tie: 0.9, holdWidth: 0.55,
  },
  // Holds the middle, and steps out now and then round the outside.
  defender: {
    runs: { behind: 0.05, diagonal: 0.1, checkSpin: 0.1, overlap: 0.6, underlap: 0.3, pocket: 0.2, swap: 0.1, giveGo: 0.2, arrive: 0.15 },
    idealPass: 7, progress: -0.15, threat: 0, wide: 0, tie: 1.2, holdWidth: 0.4,
  },
  // Wants grass in front of him: long runs, straight or round the outside.
  speedster: {
    runs: { behind: 1.2, diagonal: 0.6, checkSpin: 0.4, overlap: 1.1, underlap: 0.4, pocket: 0.1, swap: 0.2, giveGo: 0.7, arrive: 1.0 },
    idealPass: 10.5, progress: 0.25, threat: 0, wide: 0.25, tie: 1, holdWidth: 0.5,
  },
  goalkeeper: EVEN,
};

/** The same man in a team with an idea of its own: some runs more, some less, wider or not. */
export const leaned = (m: MovementStyle, o: Pick<TacticsOverride, 'runs' | 'wide' | 'holdWidth'>): MovementStyle => ({
  ...m,
  runs: Object.fromEntries((Object.keys(m.runs) as RunKind[]).map((k) => [k, m.runs[k] * (o.runs?.[k] ?? 1)])) as Record<RunKind, number>,
  wide: m.wide + (o.wide ?? 0),
  holdWidth: Math.max(m.holdWidth, o.holdWidth ?? 0),
});

/** A player with hand-edited ratings has no style: he moves the way his position usually does. */
export const movementOf = (style: PlayStyleId | null | undefined, role: PlayerRole): MovementStyle => {
  if (style && style !== 'custom') return STYLES[style];
  return role === 'FIX' ? STYLES.defender : EVEN;
};

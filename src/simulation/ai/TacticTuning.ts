import type { GameplayConfig } from '../../config/GameplayConfig';
import type { CoreTacticId } from '../../domain/models/CoreTactic';
import type { FormationStyle } from '../../domain/models/Formation';
import type { RunKind } from './MovementStyles';
import type { OffBallTuning, SupportWeights, TacticsAi } from './TeamTactics';

/** How one team plays differently from the tuning everybody shares. Whatever is left out stays as it is. */
export interface TacticsOverride {
  readonly support?: Partial<SupportWeights>;
  readonly offBall?: Partial<OffBallTuning>;
  readonly ai?: Partial<TacticsAi>;
  /** In place of what the formation says about pressing and running. */
  readonly style?: Partial<FormationStyle>;
  /** × how much everybody likes each run. */
  readonly runs?: Readonly<Partial<Record<RunKind, number>>>;
  /** Added to every player's pull toward the touchline. */
  readonly wide?: number;
  /** The alas keep at least this share of the half width while the team builds up. */
  readonly holdWidth?: number;
  /** What the man on the ball looks for in a team-mate. */
  readonly passing?: { readonly weights?: Partial<Record<keyof typeof GameplayConfig.passing.weights, number>>; readonly idealDistance?: number };
}

/**
 * The five core tactics as changes to the shared tuning. Each was played against the same team without
 * one until it looked like itself and was worth about as much (within half a goal a match).
 */
export const TacticTuning: Readonly<Record<CoreTacticId, TacticsOverride>> = {
  // Everybody back behind the halfway line; they may have the ball there. Won, it goes forward at once.
  counter: {
    style: { block: 'low', pressFrom: -0.05, counterPressers: 1, outlet: false },
    ai: { dropTo: -0.05, counterPressTime: 0.8, counterWindow: 7, counterGoalSide: 3, counterForward: 0.5 },
    runs: { behind: 1.8, diagonal: 1.3, pocket: 0.7 },
  },
  // Whoever gives the ball goes past his man for the return, and the pivot lays it off.
  oneTwo: {
    offBall: { giveAndGo: 4, deepRate: 5 },
    ai: { comboEvery: 0.8, comboBonus: 1.1, returnLane: 0.75, returnRoom: 0.25 },
    runs: { giveGo: 1.6 },
  },
  // On to the next man before anybody is there, until they are in front of goal; lost, it is hunted at once.
  tikiTaka: {
    style: { counterPressers: 2 },
    ai: { circulate: 0.5, releaseRange: 5, drawBonus: 0.3 },
    runs: { pocket: 1.4, swap: 1.2 },
  },
  // As wide as the pitch allows, round the outside, and men in the area for the ball back.
  wings: {
    holdWidth: 0.7, wide: 0.2,
    ai: { outside: 0.14, drawBonus: 0.35 },
    runs: { overlap: 2.4, arrive: 2 },
  },
  // Up to their area, and two on the ball.
  press: {
    style: { block: 'high', counterPressers: 2 },
    ai: { zoneShift: 0.16, counterPressTime: 3.5, hunters: 2 },
  },
};

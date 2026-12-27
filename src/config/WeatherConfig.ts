import { GameplayConfig } from './GameplayConfig';
import { PhysicsConfig } from './PhysicsConfig';

export type Weather = 'clear' | 'rain';

/** How a rolling ball loses speed: dv/dt = -(deceleration + damping · v). */
export interface RollSurface {
  readonly rollingDeceleration: number;
  readonly rollingDamping: number;
  readonly bounceRestitution: number;
  readonly bounceFriction: number;
}

const { rollingDeceleration, rollingDamping, bounceRestitution, bounceFriction } = PhysicsConfig.ball;
export const DRY_SURFACE: RollSurface = { rollingDeceleration, rollingDamping, bounceRestitution, bounceFriction };

/**
 * A soaked court: the ball skids on instead of slowing, and comes up lower off the bounce. The
 * physics, the players' reading of the ball and the keepers' all take the same values (see
 * `surfaceOf`), so nobody misjudges it; passes are struck as on a dry court and simply arrive hotter.
 */
export const WET_SURFACE: RollSurface = { rollingDeceleration: 0.55, rollingDamping: 0.22, bounceRestitution: 0.42, bounceFriction: 0.08 };

/** The surface under a ball (snapshots carry `wet`; absent means dry). */
export const surfaceOf = (ball: { readonly wet?: boolean }): RollSurface => (ball.wet ? WET_SURFACE : DRY_SURFACE);

/** Footing in the rain, × the dry values: it takes longer to stop, cut and get going, and a slide carries on. */
export const WET_FOOTING = { braking: 0.7, acceleration: 0.9, turnRate: 0.92, slideCarry: 1.22 } as const;

type MovementTuning = { readonly [K in keyof typeof GameplayConfig.movement]: number };

export const movementFor = (weather: Weather): MovementTuning => {
  const dry = GameplayConfig.movement;
  if (weather === 'clear') return dry;
  return {
    ...dry,
    braking: dry.braking * WET_FOOTING.braking,
    accelerationBase: dry.accelerationBase * WET_FOOTING.acceleration,
    accelerationPace: dry.accelerationPace * WET_FOOTING.acceleration,
    turnRateBase: dry.turnRateBase * WET_FOOTING.turnRate,
    turnRateAgility: dry.turnRateAgility * WET_FOOTING.turnRate,
    slideCarry: dry.slideCarry * WET_FOOTING.slideCarry,
  };
};

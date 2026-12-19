/**
 * Tunable physical constants. Units: metres, seconds, kilograms, radians.
 * These are game-balancing values, not measurements from any commercial game.
 */
export const PhysicsConfig = {
  /** Fixed simulation timestep (120 Hz). */
  fixedTimeStep: 1 / 120,
  /** Upper bound on catch-up steps after a frame stall (prevents a spiral of death). */
  maxCatchUpSteps: 12,
  gravity: 9.81,

  ball: {
    radius: 0.11,
    /** Quadratic air drag: a = -k |v| v. */
    airDrag: 0.0125,
    /** Magnus coefficient: a = k (spin × v). */
    magnus: 0.0042,
    /** Exponential spin decay rates (1/s). */
    airSpinDecay: 0.45,
    groundSpinDecay: 4.0,
    bounceRestitution: 0.56,
    /** Fraction of tangential velocity lost on each ground bounce. */
    bounceFriction: 0.2,
    /** Below this vertical impact speed the ball settles into rolling. */
    settleSpeed: 0.9,
    /** Rolling resistance: constant deceleration plus linear damping. */
    rollingDeceleration: 0.9,
    rollingDamping: 0.34,
    stopSpeed: 0.03,
    /** Maximum distance travelled per substep (tunnelling guard). */
    maxSubstepTravel: 0.045,
    maxSubsteps: 12,
  },

  goal: {
    postRadius: 0.05,
    postRestitution: 0.62,
    /** Nets absorb energy: very low restitution and strong tangential damping. */
    netRestitution: 0.05,
    netTangentialDamping: 0.6,
    /** A net swallows the ball: rebound speed off a net never exceeds this (m/s). */
    netMaxRebound: 0.45,
  },

  boards: {
    /** Advertising boards stop the ball once it is already out of play. */
    restitution: 0.25,
  },

  player: {
    radius: 0.32,
    height: 1.8,
    bodyRestitution: 0.32,
  },
} as const;

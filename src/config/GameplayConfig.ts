/**
 * Centralised gameplay tuning. All football-feel parameters live here so refinement
 * never requires editing unrelated classes. Values marked "01" are scaled by a
 * 1–99 attribute mapped to 0–1.
 */
export const GameplayConfig = {
  pitch: {
    length: 40,
    width: 20,
    goalWidth: 3,
    goalHeight: 2,
    goalDepth: 1.1,
    centreCircleRadius: 3,
    penaltyAreaRadius: 6,
    penaltyMarkDistance: 6,
    secondPenaltyMarkDistance: 10,
    cornerArcRadius: 0.25,
    /** Run-off between touchline and advertising boards. */
    runOffSide: 2.0,
    runOffEnd: 2.6,
  },

  movement: {
    walkSpeed: 2.0,
    jogSpeedBase: 3.7,
    jogSpeedPace: 0.8,
    sprintSpeedBase: 6.5,
    sprintSpeedPace: 1.0,
    jockeySpeed: 3.0,
    controlledDribbleSpeed: 2.7,
    dribbleSpeedFactor: 0.92,
    sprintDribbleFactor: 0.88,
    accelerationBase: 10,
    accelerationPace: 5,
    braking: 20,
    turnRateBase: 8,
    turnRateAgility: 5,
    /** Speed multiplier while winding up or following through a kick. */
    kickMoveFactor: 0.45,
  },

  stamina: {
    sprintDrainBase: 0.085,
    lowThreshold: 0.25,
    recoverBase: 0.035,
    recoverStamina: 0.03,
    restRecoverMultiplier: 1.8,
  },

  /**
   * Close control by touches. Between touches the ball rolls freely; each touch is timed
   * and aimed so the ball arrives just in front of where the body will be at the next
   * touch (the stride rhythm), which is how real dribbling looks. Standing still, the
   * sole rests on the ball. Changing direction re-touches the ball at once when it is
   * within reach, so turns stay responsive.
   */
  dribble: {
    loseDistance: 2.2,
    maxControlHeight: 0.6,
    /** Below this body speed with no input, the ball is held under the sole. */
    stillSpeed: 0.7,
    leadStill: 0.27,
    leadPrecise: 0.27,
    leadShield: 0.36,
    /** Touch interval (s) = base + speed·((v / sprintRef)²): ~0.4 s jogging, ~0.6 s sprinting. */
    touchIntervalBase: 0.22,
    touchIntervalSpeed: 0.55,
    sprintRef: 7.2,
    /** Precise dribbling (C): short, frequent touches. */
    touchIntervalPrecise: 0.24,
    /** Where the ball should be at the next touch, ahead of the body (m); grows with speed². */
    touchLeadMin: 0.34,
    touchLeadMax: 0.9,
    /** The foot reaches the ball within this distance of the body centre. */
    touchReach: 0.95,
    touchReachDribbling: 0.25,
    /** An input this far from the last touch direction re-touches the ball at once. */
    cutAngleDeg: 36,
    cutInterval: 0.26,
    minTouchGap: 0.11,
    /** How much the planned run follows the stick rather than the body's momentum. */
    desiredBias: 0.4,
    cutDesiredBias: 0.65,
    /** Touch error for a 0-rated dribbler (radians and relative power). */
    touchErrorRad: 0.09,
    touchPowerError: 0.08,
    /** Sole/shield/kick holds use a soft steering grip (1/s). */
    gripBase: 11,
    gripDribbling: 11,
    gripPreciseBonus: 7,
    gripSprintFactor: 0.7,
    gripPressureFactor: 0.82,
    gripSole: 20,
    /** Grip while a kick winds up, so the foot meets the ball. */
    gripKick: 26,
    /** Seconds of the owner's velocity added to a held carry point (anticipation). */
    anticipation: 0.045,
    /** Position error → velocity correction (1/s), and its cap (m/s). */
    correctionGain: 9,
    maxCorrection: 5.5,
    /** Pause before the next touch after a burst knock-on. */
    knockOnInterval: 0.3,
    /** Opponents this close make the C key shield the ball on the far side. */
    shieldRadius: 1.8,
    /** Extra turn-rate multiplier when the owner steers with the ball. */
    ownerTurnBoost: 1.35,
  },

  skills: {
    stepOver: { windup: 0, active: 0.42, recover: 0.08 },
    dragBack: { windup: 0, active: 0.34, recover: 0.1 },
    sideStep: { windup: 0, active: 0.3, recover: 0.08 },
    burst: { windup: 0, active: 0.55, recover: 0.05 },
    fakeShot: { windup: 0.15, active: 0, recover: 0.3 },
    sideStepSpeed: 4.6,
    fakeCutSpeed: 3.4,
    burstSpeedFactor: 1.12,
    burstKnock: 2.6,
    burstRelease: 0.42,
    burstStamina: 0.05,
    /** Defenders within this distance may bite on a step-over or fake shot. */
    feintRadius: 2.8,
    feintLock: 0.55,
  },

  reception: {
    radiusBase: 0.72,
    radiusDribbling: 0.18,
    controllableSpeedBase: 12,
    controllableSpeedDribbling: 10,
    heavyTouchKeep: 0.38,
    kickerIgnoreTime: 0.3,
    /** Prevents rapid ownership oscillation between nearby players. */
    possessionImmunity: 0.4,
    maxReceiveHeight: 0.75,
  },

  passing: {
    windup: 0.1,
    followThrough: 0.2,
    groundArrivalSpeed: 7.4,
    throughArrivalSpeed: 7.8,
    drivenArrivalSpeed: 11,
    drivenErrorMultiplier: 1.35,
    minSpeed: 7,
    maxSpeed: 22,
    maxDistance: 30,
    errorDegWorst: 4,
    errorDegBest: 0.4,
    pressureErrorMultiplier: 1.35,
    orientationErrorDeg: 2.5,
    loftedLaunchDeg: 30,
    throughLeadDistance: 3.5,
    /** Utility weights (normalised inputs 0–1). */
    weights: {
      alignment: 2.4,
      availability: 0.8,
      progression: 0.9,
      openSpace: 0.8,
      interceptionRisk: 1.8,
      pressure: 0.6,
      distance: 0.5,
    },
    /** Utility bonus that keeps the highlighted receiver from flickering between two. */
    previewStickiness: 0.45,
    /** When the user aims, the arrow dominates; the rest only breaks ties. */
    aimedWeights: {
      alignment: 6,
      distance: 0.7,
      openSpace: 0.35,
      progression: 0.25,
      interceptionRisk: 1.4,
    },
  },

  shooting: {
    fullChargeTime: 0.65,
    minPower: 0.3,
    speedMin: 18,
    speedMax: 29,
    windup: 0.15,
    followThrough: 0.26,
    errorDegBase: 0.6,
    errorDegSkill: 3,
    overPowerErrorDeg: 2.4,
    pressureErrorDeg: 2,
    orientationErrorDeg: 3,
    insidePostMargin: 0.28,
    lowShotHeight: 0.22,
    highShotHeight: 1.5,
    finesseSpeedFactor: 0.8,
    finesseSpin: 26,
    chipSpeedFactor: 0.52,
    chipLaunchDeg: 38,
  },

  tackle: {
    standing: { windup: 0.07, active: 0.16, recover: 0.3, reachBase: 0.95, reachDefending: 0.25, lungeSpeed: 4.4 },
    slide: { windup: 0.08, active: 0.38, recover: 0.7, reachBase: 1.05, reachDefending: 0.25, lungeSpeed: 7.6 },
    coneDeg: 80,
    victimStumble: 0.45,
    pokeSpeed: 5.5,
  },

  goalkeeper: {
    reactionDelayMax: 0.32,
    reactionDelayMin: 0.14,
    diveWindup: 0.07,
    diveActive: 0.42,
    diveRecover: 0.75,
    diveSpeedBase: 3.4,
    diveSpeedReflex: 1.4,
    handReach: 0.66,
    handRadius: 0.2,
    bodyRadius: 0.34,
    catchSpeedBase: 13,
    catchSpeedHandling: 9,
    holdTime: 1.1,
    rushRadius: 6.5,
    lineOffsetMin: 0.6,
    lineOffsetMax: 2.4,
    /** One against one: a carrier this close to goal (and this central) is closed down. */
    closeDownRange: 9.5,
    closeDownWidth: 7,
    /** The keeper sets himself this far from the carrier, at most this far off his line. */
    closeDownStandOff: 3.0,
    closeDownMaxOut: 3.0,
    /** Extra reaction time when a shot comes while the keeper is still moving (s at 4 m/s). */
    unsetReactionPenalty: 0.12,
    /** A loose touch this close is smothered at the carrier's feet (checked this often). */
    smotherReach: 1.7,
    smotherInterval: 0.35,
    /** A touch counts as loose (worth diving at) this far from the carrier's body. */
    smotherLooseGap: 0.95,
    /** Futsal's four-second rule: a keeper holding the ball releases it by then. */
    holdLimit: 4,
  },

  ai: {
    decisionInterval: 0.1,
    tacticsInterval: 0.1,
    commitmentTime: 0.38,
    shootRange: 14,
    pressureDistance: 1.8,
    tackleRange: 1.05,
    tackleCooldown: 0.9,
    supportSampleRadius: 3.2,
    switchHysteresis: 0.15,
  },

  match: {
    halfDurationSeconds: 180,
    displayMinutesPerHalf: 20,
    goalCelebrationTime: 3.2,
    outOfPlayDelay: 0.9,
    kickOffAIDelay: 0.9,
    setPieceAIDelay: 0.75,
    restartExclusionRadius: 3.5,
    halfTimeDuration: 4.0,
  },
} as const;

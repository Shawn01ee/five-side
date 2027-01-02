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
    /** Turn rate added at agility 99. */
    turnRateAgility: 5,
    /** Braking (which is what a cut is) scales with agility: this factor at 1 → at 99. */
    brakingAgilityMin: 0.75,
    brakingAgilityMax: 1.1,
    /** Body-relative running limits (see domain/rules/Locomotion). */
    lateralSpeedFactor: 0.7,
    backwardSpeedFactor: 0.5,
    travelFacingFrom: 1.0,
    travelFacingFull: 1.9,
    turnSpeedLoss: 0.6,
    /** × how fast a sliding tackle travels (above 1 on a wet court). */
    slideCarry: 1,
  },

  /** A taker stands this far behind the dead ball (m), and steps round it this fast (rad/s, m/s at most). */
  deadBall: { behind: 0.45, turn: 6, pace: 3.2 },

  /**
   * A kick on the run is one of his strides: the share of his pace he keeps through it. Kicking back
   * where he came from takes the pace off him, and on the run his body only opens so far (rad) toward
   * the kick, so that he runs on instead of turning round and back again. On one leg he can neither
   * brake nor cut: `grip` (m/s2) is all he has until the foot is down.
   */
  strideKick: {
    keep: { pass: 0.92, lofted: 0.82, chip: 0.8, shot: 0.74, header: 0.8, throw: 0.45, sideVolley: 0.45, overhead: 0 },
    back: 0.45,
    grip: 7,
    open: 0.85,
    runFrom: 2.4,
  },

  stamina: {
    sprintDrainBase: 0.085,
    lowThreshold: 0.25,
    recoverBase: 0.035,
    recoverStamina: 0.03,
    restRecoverMultiplier: 1.8,
  },

  /**
   * Close control (the "carry"). While a player has the ball, its path is driven by his
   * feet: each touch pushes it a little ahead of the body and the body catches it up at
   * the next touch, one touch per stride at a jog (every second stride sprinting, with a
   * longer push). The ball therefore always stays at the feet, and every change of its
   * motion is a visible touch. The ball's velocity is set so the normal physics step
   * lands it there, so it rolls, spins and collides like any other ball.
   */
  dribble: {
    /** After the first touch the ball is still being settled for this long (receiving). */
    receiveWindow: 0.3,
    /** An opponent this close makes the ball contested. */
    contestRadius: 1.1,
    loseDistance: 2.2,
    /**
     * As far from the middle of his body as his feet reach (m): the ring drawn round him. Inside it the
     * ball does what his feet tell it; beyond it the ball only rolls, and he has to go to it.
     */
    reach: 0.72,
    /** A knocked-on ball counts as his up to this far away, until he is on it again (within `reach`). */
    knockMaxDistance: 6,
    maxControlHeight: 0.6,
    /** A ball cushioned out of the air stays his while it drops, up to this height. */
    maxOwnedHeight: 2.2,
    /** Where the foot meets the ball, ahead of the body centre; slightly to the foot's side. */
    contactAhead: 0.3,
    footSide: 0.07,
    /** Extra distance a touch pushes the ball ahead at mid-stride (walk / jog / sprint). */
    pushWalk: 0.1,
    pushJog: 0.2,
    pushSprint: 0.34,
    /** Touch period limits (s), and strides per touch when sprinting. */
    touchMin: 0.3,
    touchMax: 0.62,
    sprintStrides: 2,
    /** Precise dribbling (C): short, frequent, tiny touches. */
    precisePeriod: 0.3,
    precisePush: 0.06,
    preciseAhead: 0.26,
    /** A stick this far from the touch direction re-touches the ball at once (a cut). */
    cutAngleDeg: 30,
    cutPeriod: 0.22,
    cutPush: 0.08,
    minTouchGap: 0.1,
    /** Sole on the ball (standing) and shielding: where it sits, and how fast it gets there. */
    stillSpeed: 0.7,
    soleAhead: 0.24,
    shieldAhead: 0.36,
    settlePeriod: 0.22,
    /** The first touch rolls the ball to his feet no faster than this on average (m/s), and takes at most this long (s). */
    gatherSpeed: 1.8,
    gatherMax: 0.55,
    /** Touch direction error for a 0-rated dribbler (radians, doubled under pressure). */
    touchErrorRad: 0.06,
    /** Fastest the carry may move the ball toward its foot point (m/s). */
    maxCarrySpeed: 15,
    /** Pause before the next touch after a burst knock-on. */
    /** Opponents this close make the C key shield the ball on the far side. */
    shieldRadius: 1.8,
    /** Extra turn-rate multiplier when the owner steers with the ball. */
    ownerTurnBoost: 1.35,
  },

  skills: {
    stepOver: { windup: 0, active: 0.42, recover: 0.08 },
    dragBack: { windup: 0, active: 0.34, recover: 0.1 },
    sideStep: { windup: 0, active: 0.3, recover: 0.08 },
    // Lasts until he catches the knocked-on ball (DribblingSystem cancels it then).
    burst: { windup: 0, active: 1.6, recover: 0.05 },
    fakeShot: { windup: 0.15, active: 0, recover: 0.3 },
    elastico: { windup: 0, active: 0.42, recover: 0.08 },
    roulette: { windup: 0, active: 0.62, recover: 0.08 },
    bodyFeint: { windup: 0, active: 0.3, recover: 0.06 },
    // Flicks and the nutmeg last until he collects the ball again (DribblingSystem ends them).
    rainbow: { windup: 0.14, active: 1.8, recover: 0.05 },
    sombrero: { windup: 0.1, active: 1.8, recover: 0.05 },
    nutmeg: { windup: 0, active: 1.4, recover: 0.05 },
    /** Elastico: the snap back across, then the burst away that way (m/s). */
    elasticoSpeed: 5.2,
    /** Roulette: how fast he slides sideways round the ball while spinning. */
    rouletteSpeed: 1.9,
    /** A tackle on a player in a roulette is this much less likely to win the ball. */
    rouletteProtection: 0.22,
    /** Rainbow flick: ball speed forward and up (m/s): lands about 4 m ahead. */
    rainbowSpeed: 4.4,
    rainbowLift: 4.9,
    /** Sombrero: shorter and higher, over a defender's head (apex about 2 m). */
    sombreroSpeed: 3.1,
    sombreroLift: 6.2,
    /** A defender this close in front turns the flick into a sombrero… */
    sombreroReach: 2.4,
    /** …and Shift + forward into a nutmeg when he is this close. */
    nutmegReach: 1.7,
    nutmegSpeed: 6.4,
    /** The beaten defender cannot touch the ball for this long (it is between his legs). */
    nutmegIgnore: 0.5,
    trickStamina: 0.03,
    /** Rabona: a longer wind-up and a little less accurate, but always the strong foot. */
    rabonaWindup: 0.2,
    rabonaErrorFactor: 1.2,
    sideStepSpeed: 4.6,
    fakeCutSpeed: 3.4,
    burstSpeedFactor: 1.12,
    /** The knocked-on ball leaves at this multiple of his top burst speed… */
    burstBallFactor: 1.15,
    /** …but at least this much faster (m/s) than he is going: on a court this small a few strides are enough. */
    burstBallGain: 2.95,
    /** …and runs free at most this long before dribbling resumes (he normally catches it sooner). */
    burstFree: 1.8,
    /** What a burst costs: this much to go, and while it lasts this many times a sprint. Tired, he has less of it. */
    burstStamina: 0.05,
    burstDrain: 4,
    /** Defenders within this distance may bite on a step-over or fake shot. */
    feintRadius: 2.8,
    feintLock: 0.55,
  },

  /** Strikes on a ball in the air. */
  aerial: {
    /** Below this height a first-time kick is an ordinary ground kick. */
    minHeight: 0.5,
    volleyMaxHeight: 1.2,
    headerMaxHeight: 2.15,
    /** From the middle of his body to the ball (m): as far as foot or head can get, and where he likes to have it. */
    volleyReach: 1.05,
    headerReach: 0.66,
    volleyAt: 0.62,
    headerAt: 0.45,
    /** He goes for it this long before it is there: at least `windup` when it is on him already, `prepare` when he sees it coming. */
    windup: 0.05,
    prepare: 0.16,
    /** Pressed early for a ball in the air beside him, he waits for it to come down to him this long. */
    patience: 0.7,
    followThrough: 0.22,
    /** A human volley or header is a single press with this power (no charge). */
    shotPower: 0.8,
    /** Looser aim than a settled strike; headers are also weaker. */
    volleyErrorFactor: 1.8,
    headerErrorFactor: 1.5,
    headerShotSpeedFactor: 0.72,
    headerPassSpeedFactor: 0.8,
    /** The press only counts for an airborne ball this close (human controller). */
    humanRange: 1.9,
    sideVolley: { maxHeight: 1.42, forwardCosMin: -0.55, forwardCosMax: 0.62 },
    overhead: {
      minHeight: 1.45,
      maxHeight: 1.83,
      reach: 0.62,
      sideReach: 0.4,
      minFallSpeed: 0.3,
      maxBallSpeed: 8.5,
      maxPlayerSpeed: 1.8,
      maxGoalDistance: 10,
      backToGoalCos: -0.74,
      opponentClearance: 1.75,
      windup: 0.12,
      followThrough: 0.72,
      shotPower: 0.73,
      shotSpeedFactor: 0.84,
      errorFactor: 2.4,
    },
  },

  /**
   * First-time passes and shots. A press made while the ball is still on its way is kept
   * until it arrives and played without a controlling touch (pre-input, as in console games).
   */
  oneTouch: {
    /** The kick starts when the ball will be this close to him at the strike. */
    strikeDistance: 0.8,
    /** The press is kept until the ball's expected arrival plus this… */
    holdAfterArrival: 0.45,
    /** …and never longer than this. */
    maxHold: 2.5,
    /** A loose ball counts as coming to him if it passes this close. */
    approachLane: 1.2,
    /** Extra aim error per m/s of incoming ball speed, scaled by (1.2 - first touch). */
    errorPerSpeed: 0.06,
  },

  reception: {
    radiusBase: 0.72,
    radiusFirstTouch: 0.18,
    /**
     * A ball on its way to him is his when a foot is on it, this far from the middle of his body (m), or
     * when it is as near as it will come; until then it rolls. Before, it was his anywhere inside the
     * radius above, and slid the rest of the way to his feet with nobody touching it.
     */
    footReach: 0.5,
    /** The man a pass is for stretches a leg for one that would run past him: this far (m). He drags it in this fast (m/s). */
    stretch: 0.95,
    dragIn: 1.8,
    /** With an opponent this near the ball (m) he does not wait for it to come to his foot, and his body is in the way: × his chances in a contest. */
    crowded: 1.15,
    shield: 1.8,
    /**
     * A defender blocks a shot only if it passes this close to him (plus a little for a good
     * defender). Receiving a pass uses the wider radius above; a shot is not a pass to be
     * collected, and a standing defender's leg does not cover 1.6 m of the pitch. Measured over 12 CPU matches: the share of
     * shots whose first touch was an outside player fell from 35% (radius 0.72) to 23%; goals per match unchanged.
     */
    shotBlockRadius: 0.5,
    shotBlockDefending: 0.18,
    controllableSpeedBase: 12,
    controllableSpeedFirstTouch: 10,
    heavyTouchKeep: 0.38,
    kickerIgnoreTime: 0.3,
    /** Prevents rapid ownership oscillation between nearby players. */
    possessionImmunity: 0.4,
    maxReceiveHeight: 0.75,
    /** Chest and head control: a ball in the air up to this height is cushioned down; harder than the ground. */
    maxAerialHeight: 1.9,
    aerialRadiusFactor: 0.8,
    aerialControllableFactor: 0.8,
  },

  /** Control follows the ball in defence (see `AutoSwitch`; seconds and metres). */
  autoSwitch: {
    /** Somebody else has to be this much sooner at the ball. */
    margin: 0.4,
    /** So much if it is asked only once, when the ball changes hands. */
    marginOnce: 0.6,
    /** Going back to the man he has just left takes this much more, for so long. */
    back: 0.5,
    backFor: 2,
    /** He is on the wrong side of it: counts as this much later. */
    wrongSide: 0.35,
    /** The way the user is running counts for this much. */
    steer: 0.15,
    /** As near as this the user is at it: nobody takes over. */
    engaged: 2,
    /** The same man has to be the better one for this long, and there is this long between two switches. */
    settle: 0.25,
    rest: 1.2,
    /** Hands off for this long after the user has switched himself. */
    hands: 1.2,
  },
  passing: {
    /** A pass key let go within this is a tap: the assisted power, exactly as before. */
    tapTime: 0.15,
    /** Held this much longer, the gauge is full. */
    fullPowerTime: 0.75,
    /** A full gauge: ground passes this much faster, lofted ones this much longer (overhit). */
    powerSpeedGain: 0.9,
    powerDistanceGain: 0.8,
    windup: 0.1,
    followThrough: 0.2,
    groundArrivalSpeed: 7.4,
    throughArrivalSpeed: 7.8,
    drivenArrivalSpeed: 11,
    drivenErrorMultiplier: 1.35,
    minSpeed: 7,
    maxSpeed: 22,
    maxDistance: 30,
    /** The pass length the assistance and the AI like best. */
    idealDistance: 9,
    errorDegWorst: 4,
    errorDegBest: 0.4,
    /** A short pass off a tap, to a man, is never wider of the mark than this (deg, before the dice). */
    errorDegAssisted: 3,
    pressureErrorMultiplier: 1.35,
    orientationErrorDeg: 2.5,
    /** Passes open up more easily than shots: only a pass this far (deg) to the strong side needs the weak foot. */
    weakFootAngleDeg: 75,
    /** Extra error at weak foot 1 (none at 99); see Footedness. */
    weakFootErrorDeg: 9,
    loftedLaunchDeg: 30,
    /** At a restart a short pass this long, through a lane this risky, is lifted over the man in the way. */
    liftDistance: 7,
    liftRisk: 0.6,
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
      /** The man the arrow is right on (within `onHimDeg` or so) is the one meant, however risky it is. */
      onHim: 3,
      onHimDeg: 13,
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
    windup: 0.12,
    followThrough: 0.26,
    errorDegBase: 0.6,
    errorDegSkill: 3,
    overPowerErrorDeg: 2.4,
    /** Struck at a full sprint, with the run still in his legs (see `strideKick`): nothing below 3 m/s, all of it from 6.5. */
    onTheRunErrorDeg: 1.5,
    /** Charge beyond this adds error (a "leathered" shot). */
    overPowerFrom: 0.92,
    /** Curler: how tight inside the post, at what height, and how much more accurate. */
    finesseMargin: 0.3,
    finesseHeight: 1.45,
    finesseErrorFactor: 1.0,
    pressureErrorDeg: 2,
    orientationErrorDeg: 3,
    /** Weak foot: a strike sharply to the strong-foot side past this angle (deg). */
    weakFootAngleDeg: 40,
    weakFootErrorDeg: 14,
    weakFootPaceLoss: 0.2,
    insidePostMargin: 0.28,
    /**
     * No angle, no goal. A shot that crosses the goal line at a shallow angle (rad: the aimed
     * path against the line; 90 degrees is straight on) is less accurate (up to `narrowErrorDeg`
     * more) and may be a mishit that flies far off line (`narrowMishitMin`..`narrowMishitMax`
     * degrees). The chance to strike it true is (1 - narrow)^1.5, with narrow 0 from `narrowAngle` up
     * and 1 at `narrowAngleMin` or below. Measured before this: a shot at the far post from 1 m off
     * the goal line and 3.5 m to the side (a crossing angle of 0.25 rad) went in 85-100% of the time
     * and the keeper could not reach it. Not the angle the goal looks from: a first version used
     * that and cut a normal mid-range shot's goals by two thirds.
     */
    narrowAngle: 0.6,
    narrowAngleMin: 0.12,
    narrowErrorDeg: 6,
    narrowMishitMin: 25,
    narrowMishitMax: 50,
    lowShotHeight: 0.22,
    highShotHeight: 1.5,
    finesseSpeedFactor: 0.93,
    finesseSpin: 60,
    chipSpeedFactor: 0.52,
    chipLaunchDeg: 38,
  },

  tackle: {
    standing: { windup: 0.07, active: 0.16, recover: 0.3, reachBase: 0.95, reachDefending: 0.25, lungeSpeed: 4.4 },
    /** He goes down at the pace he has, between `slowest` and `lungeSpeed`, and gets up out of what is left of it. */
    slide: { windup: 0.12, active: 0.4, recover: 0.54, reachBase: 1.05, reachDefending: 0.25, lungeSpeed: 6, slowest: 4.2 },
    coneDeg: 80,
    victimStumble: 0.45,
    pokeSpeed: 5.5,
    /** A ball poked away runs free of the tackler: this much faster than he goes (m/s), and not his again for this long (s). */
    pokeAhead: 1.2,
    pokeFree: 0.22,
    /** A tackle won takes the ball this fast (m/s), and this far round the man if he is in the way (rad). */
    winSpeed: 2.6,
    pastMan: 0.85,
    /** Success = base + 0.5·defending − 0.35·dribbling (+ slide, − from behind, − protection). */
    baseChance: 0.32,
    momentumProtection: 0.14,
    tightProtection: 0.1,
    /** A ball still being settled is easier to win; a shielded one harder. */
    receivingBonus: 0.1,
    shieldingProtection: 0.08,
    foul: {
      standingContactRadius: 0.33,
      slideContactRadius: 0.42,
      ballContactRadius: 0.29,
      standingLateBallGap: 0.53,
      minClosingSpeed: 2.2,
      recklessSlideSpeed: 4.35,
      excessiveSlideSpeed: 5.7,
    },
  },

  /** Accumulated fouls, cards and advantage (the match clock runs 20 display minutes in 180 s). */
  discipline: {
    /** Fouls a team may commit per half before the next one is a direct kick from the second penalty mark. */
    foulsAllowed: 5,
    /** A player's repeated fouls: the 3rd earns a yellow card. */
    persistentFouls: 3,
    /** A sent-off player's team is a player short for this long (clock seconds) or until it concedes. */
    redCardSeconds: 60,
    /** After a foul the fouled team keeps the ball: play on this long before the foul is called back. */
    advantageSeconds: 2.4,
    /** Where a sent-off player waits, beyond the boards (never in any contest or camera shot). */
    parkingZ: 30,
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
    /** Letting the ball go from his hands (rolled or kicked): time for the arm or leg to swing. */
    releaseWindup: 0.24,
    releaseFollowThrough: 0.3,
    /** Above this dive height the arm reach shrinks (by up to this fraction at +0.8 m). */
    highReachFrom: 1.2,
    highReachLoss: 0.3,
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
    /** A cross is harder to read than a shot: this much longer (s) before he moves for where it comes down. */
    crossRead: 0.1,
    /** Extra reaction time when a shot comes while the keeper is still moving (s at 4 m/s). */
    unsetReactionPenalty: 0.12,
    /** A loose touch this close is smothered at the carrier's feet (checked this often). */
    smotherReach: 1.7,
    smotherInterval: 0.35,
    /** A touch counts as loose (worth diving at) this far from the carrier's body. */
    smotherLooseGap: 0.95,
    /** Shots whose current line passes this far outside a post are left (until they bend in). */
    leaveMargin: 0.12,
    /** Futsal's four-second rule: a keeper holding the ball releases it by then. */
    holdLimit: 4,
    /** A parried shot sometimes drops in front of the keeper (a spill, a tap-in chance). */
    spillChance: 0.3,
    spillSpeedMin: 2.0,
    spillSpeedMax: 3.6,
    spillLift: 0.32,
    /** A goal scored this soon after a parry counts as a rebound goal (s). */
    reboundWindow: 3,
  },

  /**
   * Off-ball movement of the support players. A supporter whose pass lane is blocked (lane
   * risk above `blockedLane`) or who has an opponent within `markedDistance` looks again at
   * once over a wider area (`searchScale` × the sample radius); every supporter also moves
   * on to a fresh spot (at least `minShift` m from the old one) every `shiftEvery` s (±40%,
   * staggered per player; `idleFactor` times that while the carrier stands still), so nobody
   * stands waiting for the ball. 0 on `shiftEvery` = off.
   */
  /** How a supporting player scores a spot to move to (see TeamTactics.supportSpot). */
  support: { open: 1, lane: 1.3, passDistance: 0.6, idealPass: 8, crowd: 0.8, pull: 0.35, progress: 0.3, threat: 0 },
  offBall: {
    blockedLane: 0.4,
    markedDistance: 1.8,
    searchScale: 2.1,
    shiftEvery: 1.6,
    minShift: 2.6,
    idleFactor: 0.5,
    /** Seconds he runs flat out when he sets off for a new spot. */
    burst: 0.9,
    /** Runs by play style (RunBook): 0 = the single straight run of before, for self-play comparisons. */
    variety: 1,
    /** × the formation's `runEvery` between runs in behind. */
    deepRate: 0.8,
    /** Seconds between runs that offer something short (a pocket, a change of lanes). */
    linkEvery: 2.4,
    /** × each style's chance of going for the return after a pass. */
    giveAndGo: 1.6,
  },

  ai: {
    decisionInterval: 0.1,
    tacticsInterval: 0.1,
    commitmentTime: 0.38,
    shootRange: 14,
    pressureDistance: 1.8,
    tackleRange: 1.05,
    tackleCooldown: 0.9,
    /** Slide tackles: only within this distance of our goal, at about this rate when eligible. */
    slideZone: 12,
    slidesPerSecond: 0.6,
    supportSampleRadius: 3.2,
    switchHysteresis: 0.15,
    /** After winning the ball, a counter-attack may start within this window (s)… */
    counterWindow: 3,
    /** …and after losing it the team hunts it for this long before settling into its block. */
    counterPressTime: 2.5,
    /** Off the ball the AI sees the ball and opponents this long ago (reaction 1 → 99). */
    perceptionDelayMax: 0.26,
    perceptionDelayMin: 0.08,
    /** Difficulty hooks (1 and 0 = as tuned): × tackle chance, + chance of biting on a feint. */
    tackleChance: 1,
    feintBite: 0,
    /** × how often a carrier in a 1v1 tries a trick (difficulty hook; 0 = never). */
    trickRate: 1,
    /** Tricks: a defender this close ahead is a duel; per decision the carrier tries one with about this chance (× rating, × trickRate). */
    trickRange: 3,
    trickChance: 0.2,
    /** Draw and release: a defender closing in within this range makes an open pass more attractive by `releaseBonus`. */
    releaseRange: 3.6,
    releaseBonus: 0.1,
    /**
     * Draw and release, the full version: when a second defender has come at the carrier
     * (two within `drawRange`), the space he left is somewhere on the pitch. A teammate who is
     * free there (no opponent within `drawFree`, lane risk under `drawMaxRisk`, not behind the
     * carrier by more than `drawBack`) gets the ball, worth `drawBonus` on top of the pass.
     * 0 = off.
     */
    drawBonus: 0,
    drawRange: 4.5,
    drawFree: 3.2,
    drawMaxRisk: 0.4,
    drawBack: 3,
    /**
     * Marking away from the danger zone: stand this much (0..1) of the way onto the line
     * between the man and the ball (denying the pass) instead of goal-side of him. 0 = off. 0.6 beat 0 in self-play together with weakTuck (see DEVELOPMENT.md).
     */
    denyLane: 0.6,
    /** Marking at restarts: how much of a man's change of position is taken in at each tactics update (1 = at once). */
    restartRead: 0.25,
    /** Weak side: a marker whose man is more than 7 m (lateral) from the ball tucks this share of the excess toward the ball. 0 = off. */
    weakTuck: 0.8,
    // What a core tactic changes (`TacticTuning`); these values are a team without one.
    /** Until they are in front of goal: what moving the ball on before a defender is there is worth, on top of a pass. */
    circulate: 0,
    /** Added to a pass and to a dribble when the carrier chooses, and the least a shot must be worth. */
    passBonus: 0,
    dribbleBonus: 0,
    shotFrom: 0.85,
    /** A pass riskier than this is not played. */
    maxPassRisk: 0.62,
    /** Added to dribbling away from the middle, toward the touchline. */
    outside: 0,
    /** On a counter: worth of going forward, on the ball and with a pass; and how many of theirs may still be goal-side. */
    counterForward: 0,
    counterGoalSide: 1,
    /** Seconds between two combinations, and what the next pass of one is worth on top. */
    comboEvery: 3,
    comboBonus: 0.5,
    /** The return of a give-and-go: the most risk in the lane, and the least room at its end. */
    returnLane: 0.55,
    returnRoom: 0.45,
    /** The defensive shape moved up (or back), as a share of the half length. */
    zoneShift: 0,
    /** With the defence in order nobody goes further up than this (share of the half length from the middle; 1 = anywhere). */
    dropTo: 1,
    /** Players who hunt the ball in their half while the defence is in order. */
    hunters: 1,
  },

  match: {
    halfDurationSeconds: 180,
    displayMinutesPerHalf: 20,
    goalCelebrationTime: 3.2,
    outOfPlayDelay: 0.9,
    kickOffAIDelay: 0.9,
    setPieceAIDelay: 0.75,
    /** Kick-in, corner and goal clearance: this long once the ball is down (futsal law). Then he plays it to the man he has in mind. */
    setPieceLimit: 4,
    /** Corner, kick-in and goal-clearance: opponents stay 5 m away (futsal law), as for free kicks. */
    restartExclusionRadius: 5,
    foulRestartExclusionRadius: 5,
    halfTimeDuration: 4.0,
    /** Time is up and a team is on the attack: this long to finish it (s), one minute on the clock of a three-minute half. */
    lastAttack: 9,
    /** Extra time (when a match asks for it): two halves, each this share of a normal half. */
    extraHalfFactor: 0.5,
    /** The match minutes shown for an extra-time half (a real futsal extra half is 5 minutes). */
    displayMinutesPerExtraHalf: 5,
  },
} as const;

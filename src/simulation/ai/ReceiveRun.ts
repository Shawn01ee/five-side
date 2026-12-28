import type { PlayerCommand } from '../../domain/models/PlayerCommand';
import type { BallSnapshot, MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import { arrive } from '../movement/SteeringBehaviour';
import { findInterception, predictBallPosition, type Interception } from '../physics/SpatialQueries';
import { Vec2 } from '../../domain/math/Vec';

/** Pace a receiver is assumed to run at, and the pace a jog can still keep up with. */
const RUN_SPEED = 6.6;
const JOG_PACE = 3.3;
/** A ball into space may be taken this far short of the point it was aimed at. */
const SHORT_OF_TARGET = 1;

const at = new Vec2();

/**
 * Where to meet a pass. To feet: the first point he can get to. Into space: he runs on to it,
 * taking the ball at the space it was played for (or beyond) instead of standing beside its
 * path — unless an opponent would get there first, when the earliest touch is the right one.
 */
export const meetPass = (s: MatchSnapshot, self: PlayerSnapshot, ball: BallSnapshot): Interception => {
  const first = findInterception(self, ball, RUN_SPEED);
  const into = s.possession.passInto;
  if (!into || s.possession.intendedReceiverId !== self.id) return first;
  const speed = Math.hypot(ball.vx, ball.vz);
  if (speed < 0.5) return first;
  const ux = ball.vx / speed;
  const uz = ball.vz / speed;
  // Seconds until the ball is about where it was played to.
  let from = 0;
  while (from < 3) {
    predictBallPosition(ball, from, at);
    if ((into.x - at.x) * ux + (into.z - at.z) * uz <= SHORT_OF_TARGET) break;
    from += 0.05;
  }
  if (from >= 3 || from <= first.time) return first;
  predictBallPosition(ball, from, at);
  for (const o of s.players) {
    if (o.side !== self.side && !o.sentOff && findInterception(o, ball, RUN_SPEED).time < from + 0.1) return first;
  }
  return { time: from, x: at.x, z: at.z };
};

/** Run to the meeting point as fast as it takes to be there in time, without easing off on the way. */
export const runToMeet = (self: PlayerSnapshot, meet: Interception, cmd: PlayerCommand): void => {
  const dist = arrive(self.x, self.z, meet.x, meet.z, cmd, { urgent: true, stopRadius: 0.1, slowRadius: 0.8 });
  if (dist > 0.6 && dist / Math.max(0.05, meet.time - 0.15) > JOG_PACE) cmd.speedTier = 'sprint';
};

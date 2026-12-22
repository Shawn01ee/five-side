export type TeamSide = 'home' | 'away';
export type PlayerId = number;
export type CelebrationStyle = 'fistPump' | 'armsSpread' | 'armsUp';
export type TackleFoulReason = 'lateContact' | 'fromBehind' | 'dangerousSlide';
/** How bad a foul was: a card follows `reckless` (yellow) and `violent` (red). */
export type FoulSeverity = 'minor' | 'reckless' | 'violent';
export type CardColor = 'yellow' | 'red';
export type PlayerRole = 'GK' | 'FIX' | 'ALA_L' | 'ALA_R' | 'PIV';
/** +1 when a team attacks toward +X, -1 toward -X. */
export type AttackDirection = 1 | -1;
/** A strike on a ball in the air: with the foot (volley) or the head (header). */
export type AerialKind = 'volley' | 'header';
export type AerialShotKind = AerialKind | 'sideVolley' | 'overhead';
/**
 * How a player in possession has the ball: just taking it (receiving), running with it
 * (dribbling), sole on it (holding), screening it from a challenger (shielding), or
 * with an opponent at his feet (contested).
 */
/**
 * A team's phase of play (TeamTactics). In possession: build-up, progression, final third
 * or a counter-attack; out of it: counter-press, organised defence or recovery.
 */
export type TacticalPhase =
  | 'buildUp'
  | 'progression'
  | 'finalThird'
  | 'counterAttack'
  | 'counterPress'
  | 'organisedDefence'
  | 'recovery'
  | 'looseBall'
  | 'setPiece'
  | 'stoppage';

export type ControlPhase = 'receiving' | 'dribbling' | 'holding' | 'shielding' | 'contested';

export const otherSide = (side: TeamSide): TeamSide => (side === 'home' ? 'away' : 'home');

export const RoleLabels: Record<PlayerRole, string> = {
  GK: 'GK',
  FIX: 'FIX',
  ALA_L: 'ALA-L',
  ALA_R: 'ALA-R',
  PIV: 'PIV',
};

import type { Formation } from './Formation';
import type { PlayerRole } from './Types';

/** What a shape looks like with the ball, and without it. */
export type BoardPhase = 'attack' | 'defend';

/** A place on the tactics board in per cent, from the left edge and from the top. The team attacks up. */
export interface BoardSpot {
  readonly role: PlayerRole;
  readonly left: number;
  readonly top: number;
}

/** How much of the board the pitch's half width and half length take up (the rest keeps the men off its edges). */
const REACH = { x: 44, y: 45 } as const;
/** Our men stand this far apart at least, or their faces would cover each other. */
const APART = { left: 19, top: 14.5 } as const;
/** An opponent's mark is small: it only has to step out from behind one of our men. */
const FOE_CLEAR = { left: 11, top: 9.5 } as const;

const spotsOf = (formation: Formation, phase: BoardPhase): BoardSpot[] =>
  formation.slots.map((s) => ({ role: s.role, left: 50 + s[phase].z * REACH.x, top: 50 - s[phase].x * REACH.y }));

/** Where the five stand. Two who would overlap are drawn a little further apart. */
export const boardSpots = (formation: Formation, phase: BoardPhase): readonly BoardSpot[] => {
  const spots = spotsOf(formation, phase).map((s) => ({ ...s }));
  for (let pass = 0; pass < 30; pass++) {
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const a = spots[i]!;
        const b = spots[j]!;
        if (Math.abs(a.left - b.left) >= APART.left || Math.abs(a.top - b.top) >= APART.top) continue;
        // Whichever way is shorter: sideways for two beside each other, up and down for two in a line.
        const wide = APART.left - Math.abs(a.left - b.left);
        const high = APART.top - Math.abs(a.top - b.top);
        if (wide < high) {
          const [left, right] = a.left <= b.left ? [a, b] : [b, a];
          left.left -= wide / 2;
          right.left += wide / 2;
          continue;
        }
        const [upper, lower] = a.top <= b.top ? [a, b] : [b, a];
        // The keeper stays on his line: the man in front of him makes the room.
        if (lower.role === 'GK') upper.top -= high;
        else {
          upper.top -= high / 2;
          lower.top += high / 2;
        }
      }
    }
  }
  return spots;
};

/** The other side on the same board: they come down it, and defend while we attack. */
export const foeSpots = (formation: Formation, phase: BoardPhase, ours: readonly BoardSpot[]): readonly BoardSpot[] =>
  spotsOf(formation, phase === 'attack' ? 'defend' : 'attack').map(({ role, left, top }) => {
    let x = 100 - left;
    const y = 100 - top;
    const hidden = ours.find((o) => Math.abs(o.left - x) < FOE_CLEAR.left && Math.abs(o.top - y) < FOE_CLEAR.top);
    if (hidden) x = hidden.left + (x < hidden.left || (x === hidden.left && x > 50) ? -FOE_CLEAR.left : FOE_CLEAR.left);
    return { role, left: x, top: y };
  });

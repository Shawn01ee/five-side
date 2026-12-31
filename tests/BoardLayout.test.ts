import { describe, expect, it } from 'vitest';
import { boardSpots, foeSpots, type BoardPhase } from '../src/domain/models/BoardLayout';
import { FormationList } from '../src/domain/models/Formation';

const PHASES: readonly BoardPhase[] = ['attack', 'defend'];

describe('Tactics board', () => {
  it('shows every man of every formation: on the board, and nobody behind another', () => {
    for (const f of FormationList) {
      for (const phase of PHASES) {
        const spots = boardSpots(f, phase);
        expect(spots, `${f.id} ${phase}`).toHaveLength(5);
        spots.forEach((a, i) => {
          expect(a.left, `${f.id} ${phase} ${a.role}`).toBeGreaterThan(9);
          expect(a.left, `${f.id} ${phase} ${a.role}`).toBeLessThan(91);
          expect(a.top, `${f.id} ${phase} ${a.role}`).toBeGreaterThan(8);
          expect(a.top, `${f.id} ${phase} ${a.role}`).toBeLessThan(94);
          for (const b of spots.slice(i + 1)) {
            expect(Math.abs(a.left - b.left) > 18.9 || Math.abs(a.top - b.top) > 14, `${f.id} ${phase} ${a.role}/${b.role}`).toBe(true);
          }
        });
      }
    }
  });

  it('attacks up the board: the team is higher with the ball than without it, the left ala on the left', () => {
    for (const f of FormationList) {
      const mean = (phase: BoardPhase): number => boardSpots(f, phase).reduce((a, s) => a + s.top, 0) / 5;
      expect(mean('attack'), f.id).toBeLessThan(mean('defend'));
      const at = new Map(boardSpots(f, 'attack').map((s) => [s.role, s]));
      expect(at.get('GK')!.top, f.id).toBeGreaterThan(80);
      expect(at.get('ALA_L')!.left, f.id).toBeLessThan(at.get('ALA_R')!.left);
    }
  });

  it('the opponents come from the other end, and none of them hides behind one of ours', () => {
    for (const ours of FormationList) {
      for (const theirs of FormationList) {
        for (const phase of PHASES) {
          const us = boardSpots(ours, phase);
          const them = foeSpots(theirs, phase, us);
          expect(them.find((s) => s.role === 'GK')!.top).toBeLessThan(15);
          for (const s of them) {
            expect(s.left).toBeGreaterThan(2);
            expect(s.left).toBeLessThan(98);
            // A mark may touch a name, but its middle is never under a face.
            expect(us.some((o) => Math.abs(o.left - s.left) < 5 && Math.abs(o.top - s.top) < 4), `${ours.id} v ${theirs.id} ${phase} ${s.role}`).toBe(false);
          }
        }
      }
    }
  });
});

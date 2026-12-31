import { Color, Mesh, ShaderMaterial, Texture } from 'three';
import { describe, expect, it } from 'vitest';
import { DefaultHomeTeam } from '../src/application/DefaultRosters';
import { repairTeam } from '../src/domain/rules/RosterRules';
import { TeamCatalogue } from '../src/application/ClubRosters';
import { SeasonTeams } from '../src/application/SeasonTeams';
import { HAIR_STYLE_NAMES, numberColour } from '../src/rendering/views/PlayerLooks';
import { HAIR_CUTS, PlayerRig, RigMaterialCache, hairCutIndex, hairGeometry, headParts, skullGeometry } from '../src/rendering/views/PlayerRig';
import { PIXEL_DIGITS, shirtDigits, shirtNumberSize } from '../src/rendering/world/TextureFactory';

/** Positions of the vertices a geometry's faces actually use. */
const usedVertices = (style: number | null): Array<[number, number, number]> => {
  const g = style === null ? skullGeometry() : hairGeometry(style);
  const p = g.getAttribute('position');
  const index = g.getIndex()!;
  const out: Array<[number, number, number]> = [];
  for (let i = 0; i < index.count; i++) {
    const v = index.getX(i);
    out.push([p.getX(v), p.getY(v), p.getZ(v)]);
  }
  return out;
};

const extent = (pts: Array<[number, number, number]>, axis: 0 | 1 | 2, pick: (p: [number, number, number]) => boolean = () => true) => {
  const vals = pts.filter(pick).map((p) => p[axis]);
  return { min: Math.min(...vals), max: Math.max(...vals) };
};

describe('player head', () => {
  it('is a skull, not a ball: the jaw narrows to the chin and the chin comes forward', () => {
    const skull = usedVertices(null);
    const cheeks = extent(skull, 2, (p) => Math.abs(p[1]) < 0.06);
    const jaw = extent(skull, 2, (p) => p[1] < -0.35);
    expect(jaw.max).toBeLessThan(cheeks.max * 0.75);
    // The lowest part of the head sits in front of its centre (the chin, not the nape).
    const lowest = skull.reduce((a, b) => (b[1] < a[1] ? b : a));
    expect(lowest[0]).toBeGreaterThan(0);
  });

  it('keeps every haircut off the face (eyes, nose, mouth)', () => {
    for (let style = 0; style < HAIR_CUTS.length; style++) {
      const onFace = usedVertices(style).filter((p) => p[0] > 0.3 && p[1] > -0.4 && p[1] < 0.08 && Math.abs(p[2]) < 0.24);
      expect(onFace, `style ${style}`).toEqual([]);
    }
  });

  it('covers the crown with every haircut', () => {
    const crown = extent(usedVertices(null), 1).max;
    for (let style = 0; style < HAIR_CUTS.length; style++) {
      expect(extent(usedVertices(style), 1).max, `style ${style}`).toBeGreaterThan(crown);
    }
  });

  it('offers six cuts with different outlines', () => {
    expect(HAIR_CUTS).toHaveLength(6);
    expect(HAIR_STYLE_NAMES).toEqual(['크롭', '버즈컷', '긴 머리', '곱슬', '포마드', '드레드']);
    const top = (s: number) => extent(usedVertices(s), 1).max;
    const wide = (s: number) => extent(usedVertices(s), 2, (p) => p[1] < 0.2).max;
    const low = (s: number) => extent(usedVertices(s), 1, (p) => p[0] < 0).min;
    // Buzz cut tight, the crop's texture higher, the quiff higher still, curls highest.
    expect(top(1)).toBeLessThan(top(0) - 0.02);
    expect(top(4)).toBeGreaterThan(top(0) + 0.03);
    expect(top(3)).toBeGreaterThan(top(4));
    // Curls the widest at the sides; the quiff's faded sides tighter than the crop's.
    expect(wide(3)).toBeGreaterThan(wide(0) + 0.04);
    expect(wide(4)).toBeLessThan(wide(0));
    // Longer hair falls well below the crop at the back.
    expect(low(2)).toBeLessThan(low(0) - 0.25);
    // Hair over the ears has no ears poking through it.
    expect(HAIR_CUTS[2]!.ears).toBe(false);
    expect(HAIR_CUTS[5]!.ears).toBe(false);
  });

  it('hangs dreadlocks to the shoulders, round the back and sides but not over the face', () => {
    const below = (style: number) => {
      const p = headParts(style).hair.getAttribute('position');
      const out: Array<[number, number]> = [];
      for (let i = 0; i < p.count; i++) if (p.getY(i) < -0.03) out.push([p.getX(i), p.getY(i)]);
      return out;
    };
    // Ropes reach below the chin (head-local 0) towards the shoulders, and never in front of the cheeks.
    const ropes = below(5);
    expect(ropes.length).toBeGreaterThan(HAIR_CUTS[5]!.locks * 4);
    expect(Math.min(...ropes.map((r) => r[1]))).toBeLessThan(-0.07);
    expect(Math.max(...ropes.map((r) => r[0]))).toBeLessThan(0.06);
    // No other cut hangs that low.
    for (const style of [0, 1, 2, 3, 4]) expect(below(style), `style ${style}`).toEqual([]);
  });

  it('draws a head in three shapes (skin, eyes, hair), shared by every player with the cut', () => {
    const materials = new RigMaterialCache();
    const make = () =>
      new PlayerRig({ height: 1.8, skin: 0x8d5a3b, hair: 0x1b1514, hairStyle: 5, jersey: 0xc0302a, sleeve: 0xc0302a, shorts: 0xffffff, socks: 0xc0302a, boots: 0x1c1d22, longSleeves: false, numberTexture: null }, materials);
    const a = make();
    const b = make();
    expect(a.head.children).toHaveLength(3);
    a.head.children.forEach((c, i) => expect((c as Mesh).geometry).toBe((b.head.children[i] as Mesh).geometry));
    materials.dispose();
  });

  it('wraps any hairStyle number into the list, keeping the old four numbers', () => {
    expect([0, 1, 2, 3, 4, 5].map(hairCutIndex)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(hairCutIndex(6)).toBe(0);
    expect(hairCutIndex(-1)).toBe(5);
  });

  it('lets a saved team keep every cut, and clamps beyond the last', () => {
    const raw = structuredClone(DefaultHomeTeam) as unknown as { players: Array<{ hairStyle: number }> };
    raw.players[1]!.hairStyle = HAIR_CUTS.length - 1;
    raw.players[2]!.hairStyle = 9;
    const { team } = repairTeam(raw, DefaultHomeTeam);
    expect(team.players[1]!.hairStyle).toBe(HAIR_CUTS.length - 1);
    expect(team.players[2]!.hairStyle).toBe(HAIR_CUTS.length - 1);
  });
});

describe('back number', () => {
  it('is a 3×5 pixel font, one digit or two', () => {
    expect(PIXEL_DIGITS).toHaveLength(10);
    for (const d of PIXEL_DIGITS) {
      expect(d).toHaveLength(5);
      for (const row of d) expect(row).toMatch(/^[#.]{3}$/);
    }
    expect(new Set(PIXEL_DIGITS.map((d) => d.join('|'))).size).toBe(10);
    expect(shirtDigits(7)).toEqual([7]);
    expect(shirtDigits(10)).toEqual([1, 0]);
    expect(shirtDigits(120)).toEqual([9, 9]);
    expect(shirtNumberSize(1)).toEqual({ width: 3, height: 5 });
    expect(shirtNumberSize(2)).toEqual({ width: 7, height: 5 });
  });

  it('hangs between the shoulder blades, and never disappears for being off to the side', () => {
    const t = new Texture();
    t.image = shirtNumberSize(2);
    const materials = new RigMaterialCache();
    const rig = new PlayerRig({ height: 1.8, skin: 0xdba57f, hair: 0x1b1514, hairStyle: 0, jersey: 0xc0302a, sleeve: 0xc0302a, shorts: 0xffffff, socks: 0xc0302a, boots: 0x1c1d22, longSleeves: false, numberTexture: t }, materials);
    const number = rig.chest.children.find((c): c is Mesh => c instanceof Mesh && c.material instanceof ShaderMaterial)!;
    expect(number.position.x).toBeLessThan(0);
    expect(number.position.z).toBe(0);
    expect(number.frustumCulled).toBe(false);
    expect(number.castShadow).toBe(false);
    materials.dispose();
  });

  it('can be read on every shirt', () => {
    const light = (c: Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b + 0.05;
    for (const team of [...TeamCatalogue, ...SeasonTeams.map((s) => s.team)]) {
      for (const keeper of [false, true]) {
        const [a, b] = [light(new Color(keeper ? team.kit.goalkeeperPrimary : team.kit.primary)), light(new Color(numberColour(team, keeper)))];
        expect(Math.max(a, b) / Math.min(a, b), `${team.name} ${keeper}`).toBeGreaterThanOrEqual(2.99);
      }
    }
  });
});

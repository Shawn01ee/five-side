import type { TeamKit } from '../entities/Team';
import { Formations } from '../models/Formation';
import { PlayerAttributes, toRatings, type AttributePresetId, type AttributeValues } from '../models/PlayerAttributes';
import type { PlayerSetup, TeamSetup } from '../models/TeamSetup';
import type { PlayerRole } from '../models/Types';
import { tr } from '../../i18n/Language';

export const ROLES: readonly PlayerRole[] = ['GK', 'FIX', 'ALA_L', 'ALA_R', 'PIV'];
export const ROLE_NAMES: Readonly<Record<PlayerRole, string>> = {
  GK: tr('골키퍼', 'Goalkeeper'),
  FIX: tr('픽소', 'Fixo'),
  ALA_L: tr('왼쪽 알라', 'Left ala'),
  ALA_R: tr('오른쪽 알라', 'Right ala'),
  PIV: tr('피보', 'Pivot'),
};
export const PLAY_STYLES: readonly AttributePresetId[] = ['balanced', 'playmaker', 'finisher', 'dribbler', 'defender', 'speedster', 'goalkeeper'];
export const PLAY_STYLE_NAMES: Readonly<Record<AttributePresetId, string>> = {
  balanced: tr('밸런스', 'Balanced'),
  playmaker: tr('플레이메이커', 'Playmaker'),
  finisher: tr('피니셔', 'Finisher'),
  dribbler: tr('드리블러', 'Dribbler'),
  defender: tr('수비수', 'Defender'),
  speedster: tr('스피드', 'Speedster'),
  goalkeeper: tr('골키퍼', 'Goalkeeper'),
};
export const ATTRIBUTE_KEYS = ['pac', 'sho', 'pas', 'dri', 'def', 'sta', 'agi', 'cmp', 'ftc', 'wkf', 'rea', 'ref', 'han', 'pos'] as const satisfies readonly (keyof AttributeValues)[];
/** The ratings an outfield player's editor shows (everything but the goalkeeper three). */
export const OUTFIELD_ATTRIBUTE_KEYS = ATTRIBUTE_KEYS.slice(0, 11);
/** Ratings added after the first release; saved rosters may lack them. */
const LATER_KEYS = ['agi', 'cmp', 'ftc', 'wkf', 'rea'] as const;

type RoleSlot = { role: PlayerRole };

/** Move a player into a position, giving the previous occupant the vacated role. */
export const assignRole = (players: readonly RoleSlot[], player: RoleSlot, role: PlayerRole): void => {
  const holder = players.find((p) => p.role === role);
  if (holder) holder.role = player.role;
  player.role = role;
};

/** The same club player: by where he came from, or by name when either was never picked from a club. */
export const isSamePlayer = (a: PlayerSetup, b: PlayerSetup): boolean =>
  a.origin !== undefined && b.origin !== undefined ? a.origin === b.origin : a.name === b.name;

/**
 * The player who takes the place at `index`. He plays that position, whatever his own, so the
 * line-up stays valid, and keeps his shirt number unless a teammate wears it: then he gets the
 * number that was just freed.
 */
export const signPlayer = (players: readonly PlayerSetup[], index: number, signing: PlayerSetup): PlayerSetup => {
  const leaving = players[index]!;
  const taken = new Set(players.filter((_, i) => i !== index).map((p) => p.shirtNumber));
  let shirtNumber = signing.shirtNumber;
  if (taken.has(shirtNumber)) shirtNumber = leaving.shirtNumber;
  while (taken.has(shirtNumber)) shirtNumber = (shirtNumber % 99) + 1;
  return { ...signing, attributes: { ...signing.attributes }, role: leaving.role, shirtNumber };
};

export interface RosterIssue {
  readonly level: 'error' | 'warning';
  readonly message: string;
}

/** What the team editor refuses to save, and what it only warns about. */
export const checkTeam = (team: TeamSetup, label: string): RosterIssue[] => {
  const issues: RosterIssue[] = [];
  if (!team.name.trim()) issues.push({ level: 'error', message: tr(`${label}: 팀 이름을 입력하세요.`, `${label}: enter a team name.`) });
  for (const role of ROLES) {
    const n = team.players.filter((p) => p.role === role).length;
    if (n !== 1) issues.push({ level: 'error', message: tr(`${label}: ${ROLE_NAMES[role]}는 정확히 한 명이어야 합니다 (지금 ${n}명).`, `${label}: exactly one ${ROLE_NAMES[role]} is required (now ${n}).`) });
  }
  const numbers = new Map<number, number>();
  for (const p of team.players) numbers.set(p.shirtNumber, (numbers.get(p.shirtNumber) ?? 0) + 1);
  for (const [num, count] of numbers) if (count > 1) issues.push({ level: 'error', message: tr(`${label}: 등번호 ${num}번이 겹칩니다.`, `${label}: shirt number ${num} is used twice.`) });
  team.players.forEach((p, i) => {
    if (!p.name.trim()) issues.push({ level: 'error', message: tr(`${label}: ${i + 1}번째 선수의 이름이 비었습니다.`, `${label}: player ${i + 1} has no name.`) });
  });
  return issues;
};

export const checkTeams = (home: TeamSetup, away: TeamSetup): RosterIssue[] => {
  const issues = [...checkTeam(home, tr('홈', 'Home')), ...checkTeam(away, tr('원정', 'Away'))];
  if (kitsClash(home, away)) {
    issues.push({ level: 'warning', message: tr('두 팀 유니폼 색이 비슷해서 경기 중 구분하기 어렵습니다.', 'The two kits look alike, so the teams are hard to tell apart in play.') });
  }
  return issues;
};

/** Shirts too alike to tell the teams apart in play. */
export const kitsClash = (a: TeamSetup, b: TeamSetup): boolean => colourDistance(a.kit.primary, b.kit.primary) < 70;

const colourDistance = (a: number, b: number): number => {
  const dr = ((a >> 16) & 255) - ((b >> 16) & 255);
  const dg = ((a >> 8) & 255) - ((b >> 8) & 255);
  const db = (a & 255) - (b & 255);
  return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11);
};

// ---------------------------------------------------------------------------
// Repair: turn untrusted stored data into a valid team, field by field.
// ---------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback: string, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : fallback);
const num = (v: unknown, fallback: number, min: number, max: number, integer = true): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  const c = Math.min(max, Math.max(min, v));
  return integer ? Math.round(c) : c;
};
const colour = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffff ? v : fallback);

const repairKit = (raw: unknown, fallback: TeamKit): TeamKit => {
  const r = isRecord(raw) ? raw : {};
  return {
    primary: colour(r.primary, fallback.primary),
    secondary: colour(r.secondary, fallback.secondary),
    shorts: colour(r.shorts, fallback.shorts),
    socks: colour(r.socks, fallback.socks),
    goalkeeperPrimary: colour(r.goalkeeperPrimary, fallback.goalkeeperPrimary),
    goalkeeperSecondary: colour(r.goalkeeperSecondary, fallback.goalkeeperSecondary),
  };
};

/**
 * Ratings a roster saved before they existed get from the player's own style, or, for
 * a custom player, from the ratings they already have (not from the example player).
 */
const laterRatings = (base: Record<keyof AttributeValues, number>, style: AttributePresetId | 'custom' | undefined): Pick<AttributeValues, (typeof LATER_KEYS)[number]> => {
  if (style && style !== 'custom') {
    const p = PlayerAttributes.presetValues(style);
    return { agi: p.agi, cmp: p.cmp, ftc: p.ftc, wkf: p.wkf, rea: p.rea };
  }
  const avg = (a: number, b: number): number => Math.round((a + b) / 2);
  return {
    agi: avg(base.pac, base.dri),
    cmp: avg(base.sho, base.pas),
    ftc: avg(base.dri, base.pas),
    wkf: Math.round(base.pas * 0.85),
    rea: avg(base.def, base.pac),
  };
};

const repairAttributes = (raw: unknown, fallback: AttributeValues, style: AttributePresetId | 'custom' | undefined): AttributeValues => {
  const r = isRecord(raw) ? raw : {};
  const out = { ...fallback } as Record<keyof AttributeValues, number>;
  for (const k of ATTRIBUTE_KEYS) out[k] = num(r[k], fallback[k], 1, 99);
  if (isRecord(raw)) {
    const later = laterRatings(out, style);
    for (const k of LATER_KEYS) if (typeof r[k] !== 'number') out[k] = num(later[k], fallback[k], 1, 99);
  }
  return out;
};

const repairPlayer = (raw: unknown, fallback: PlayerSetup): PlayerSetup => {
  const r = isRecord(raw) ? raw : {};
  const role = ROLES.includes(r.role as PlayerRole) ? (r.role as PlayerRole) : fallback.role;
  const style = r.playStyle === 'custom' || PLAY_STYLES.includes(r.playStyle as AttributePresetId) ? (r.playStyle as AttributePresetId | 'custom') : fallback.playStyle;
  return {
    name: str(r.name, fallback.name, 20).trim() || fallback.name,
    nickname: str(r.nickname, fallback.nickname, 12),
    shirtNumber: num(r.shirtNumber, fallback.shirtNumber, 1, 99),
    role,
    height: num(r.height, fallback.height, 1.6, 1.95, false),
    skinTone: num(r.skinTone, fallback.skinTone, 0, 4),
    hairStyle: num(r.hairStyle, fallback.hairStyle, 0, 5),
    hairColor: num(r.hairColor, fallback.hairColor, 0, 4),
    preferredFoot: r.preferredFoot === 'left' || r.preferredFoot === 'right' ? r.preferredFoot : fallback.preferredFoot,
    attributes: repairAttributes(r.attributes, fallback.attributes, style),
    ...(style ? { playStyle: style } : {}),
    ...(typeof r.origin === 'string' && /^[A-Z]{3}(\d{2})?-\d{1,2}$/.test(r.origin) ? { origin: r.origin } : {}),
  };
};

/**
 * Repairs stored team data: every field is type- and range-checked, falling back to the
 * default team's value. A team whose positions no longer form a valid line-up falls back
 * to the default line-up entirely.
 */
export const repairTeam = (raw: unknown, fallback: TeamSetup): { team: TeamSetup; repaired: boolean } => {
  if (!isRecord(raw)) return { team: fallback, repaired: raw !== undefined };
  const players = Array.isArray(raw.players) ? raw.players : [];
  const team: TeamSetup = {
    name: str(raw.name, fallback.name, 24).trim() || fallback.name,
    abbreviation: str(raw.abbreviation, fallback.abbreviation, 3).trim() || fallback.abbreviation,
    kit: repairKit(raw.kit, fallback.kit),
    formationId: typeof raw.formationId === 'string' && raw.formationId in Formations ? raw.formationId : fallback.formationId,
    players: fallback.players.map((fp, i) => repairPlayer(players[i], fp)),
  };
  const valid = checkTeam(team, '').every((issue) => issue.level !== 'error');
  const repaired = canonical(team) !== canonical(raw);
  return valid ? { team, repaired } : { team: fallback, repaired: true };
};

/** JSON with object keys sorted, so equal data compares equal regardless of key order. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, value: unknown) =>
    isRecord(value) ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]])) : value,
  );

/** A team saved when ratings were still on the scale rosters are written on: the same team on today's scale. */
export const rerated = (raw: unknown): unknown =>
  isRecord(raw) && Array.isArray(raw.players) ? { ...raw, players: raw.players.map((p: unknown) => (isRecord(p) && isRecord(p.attributes) ? { ...p, attributes: toRatings(p.attributes) } : p)) } : raw;

/** Ratings for a play style (keeps the goalkeeper ratings sensible for keepers). */
export const presetAttributes = (style: AttributePresetId): AttributeValues => {
  return PlayerAttributes.preset(style).toValues();
};

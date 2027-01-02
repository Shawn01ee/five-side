// Writes docs/PLAYERS.md, docs/players.csv and the card sheets in docs/players from the game's own data and cards.
// Needs Playwright, which the game itself does not: npx -y -p playwright node scripts/roster.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');

const COUNTRY = {
  ARG: '아르헨티나', AUS: '호주', BEL: '벨기에', BRA: '브라질', CIV: '코트디부아르', CMR: '카메룬', CRO: '크로아티아', CZE: '체코', DEN: '덴마크', EGY: '이집트', ENG: '잉글랜드', ESP: '스페인',
  FRA: '프랑스', GER: '독일', ITA: '이탈리아', KOR: '대한민국', NED: '네덜란드', NOR: '노르웨이', POL: '폴란드', POR: '포르투갈', SRB: '세르비아', URU: '우루과이', WAL: '웨일스',
};
const FIELD = ['pac', 'sho', 'pas', 'dri', 'def', 'sta', 'agi', 'cmp', 'ftc', 'wkf', 'rea'];
const KEEPER = ['ref', 'han', 'pos'];
const TIER = { legend: '레전드', gold: '골드', silver: '실버', bronze: '브론즈', street: '동네' };

const server = await createServer({ server: { port: 5199, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();

/** The game's data in one language, group by group. */
const load = async (lang) => {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' })).newPage();
  await page.addInitScript((l) => { localStorage.setItem('five-side.language', l); localStorage.setItem('five-side.prologue-seen', '1'); }, lang);
  await page.goto('http://localhost:5199/');
  await page.waitForFunction(() => window.fiveSide?.mode === 'title');
  const groups = await page.evaluate(async () => {
    window.fiveSide.loop.stop();
    const at = (p) => import(/* @vite-ignore */ `/src/${p}.ts`);
    const [{ PlayerPool, StreetPool }, { TeamCatalogue }, { SeasonTeams }, { frameOf }, { overall, teamOverall }, { formationById }, { RoleLabels }, { PLAY_STYLE_NAMES }] = await Promise.all([
      at('application/PlayerPool'), at('application/ClubRosters'), at('application/SeasonTeams'), at('application/Tiers'), at('domain/rules/Overall'), at('domain/models/Formation'), at('domain/models/Types'), at('domain/rules/RosterRules'),
    ]);
    const card = (c) => ({
      origin: c.player.origin, name: c.player.name, number: c.player.shirtNumber, role: RoleLabels[c.player.role], keeper: c.player.role === 'GK', nation: c.nation, team: c.club.name, season: c.season,
      tier: frameOf(c.player), ovr: overall(c.player), style: PLAY_STYLE_NAMES[c.player.playStyle], foot: c.player.preferredFoot, height: Math.round(c.player.height * 100), attributes: c.player.attributes,
    });
    const side = (id, team, season, kind) => ({ id, kind, name: team.name, season, ovr: teamOverall(team), formation: formationById(team.formationId).label, cards: PlayerPool.filter((c) => c.from === id).map(card) });
    const legends = PlayerPool.filter((c) => frameOf(c.player) === 'legend').map(card).sort((a, b) => b.ovr - a.ovr);
    return [
      { id: 'legends', kind: 'legends', name: '', season: null, cards: legends },
      ...TeamCatalogue.map((t) => side(t.abbreviation, t, null, 'club')),
      ...SeasonTeams.map((t) => side(t.id, t.team, t.season, t.colour === t.nations[0] || t.season.length === 4 ? 'nation' : 'season')),
      { id: 'DNG', kind: 'street', name: StreetPool[0].club.name, season: null, cards: StreetPool.map(card) },
    ];
  });
  return { page, groups };
};

const ko = await load('ko');
const en = await load('en');
const english = new Map(en.groups.flatMap((g) => g.cards.map((c) => [c.origin, c.name])));

await mkdir('docs/players', { recursive: true });
for (const g of ko.groups) {
  await ko.page.evaluate(async (origins) => {
    const { PlayerPool, StreetPool } = await import('/src/application/PlayerPool.ts');
    const { cardFace } = await import('/src/presentation/PlayerCard.ts');
    const all = [...PlayerPool, ...StreetPool];
    if (!document.querySelector('#flat')) {
      // Flat colours instead of the shine and the gradient: a tenth of the size.
      const flat = document.createElement('style');
      flat.id = 'flat';
      flat.textContent = 'body > :not(#sheet){display:none!important}body{background:#0b1417}#sheet .fc{background:linear-gradient(var(--t2) 112px,#0b1417 0)!important}#sheet .fc::after{display:none}';
      document.head.append(flat);
    }
    const sheet = document.createElement('div');
    sheet.id = 'sheet';
    sheet.style.cssText = 'position:absolute;left:0;top:0;display:grid;grid-template-columns:repeat(5,206px);gap:12px;padding:12px;background:#0b1417';
    for (const o of origins) sheet.append(cardFace(all.find((c) => c.player.origin === o)));
    document.querySelector('#sheet')?.remove();
    document.body.append(sheet);
    await document.fonts.ready;
    await Promise.all([...sheet.querySelectorAll('img')].map((i) => i.decode()));
  }, g.cards.map((c) => c.origin));
  await ko.page.setViewportSize({ width: 1200, height: Math.max(900, Math.ceil(g.cards.length / 5) * 400) });
  const { width, height } = await ko.page.locator('#sheet').boundingBox();
  await ko.page.screenshot({ path: `docs/players/${g.id}.png`, clip: { x: 0, y: 0, width: Math.ceil(width), height: Math.ceil(height) } });
}
await browser.close();
await server.close();

const country = (c) => (c.nation === null ? '-' : (COUNTRY[c.nation] ?? c.nation));
const row = (cells) => `| ${cells.join(' | ')} |`;
const table = (cards, withTeam = false) => {
  const keys = [...FIELD, ...(cards.some((c) => c.keeper) ? KEEPER : [])];
  const head = ['OVR', '등급', '선수', '영문', ...(withTeam ? ['소속', '연도'] : []), '번호', '포지션', '나라', '스타일', '주발', '키', ...keys.map((k) => k.toUpperCase())];
  return [
    row(head), row(head.map((h) => (['등급', '선수', '영문', '소속', '연도', '포지션', '나라', '스타일', '주발'].includes(h) ? '---' : '---:'))),
    ...cards.map((c) => row([`**${c.ovr}**`, TIER[c.tier], `**${c.name}**`, english.get(c.origin), ...(withTeam ? [c.team, c.season ?? '-'] : []), c.number, c.role, country(c), c.style, c.foot === 'left' ? '왼발' : '오른발', c.height, ...keys.map((k) => (KEEPER.includes(k) && !c.keeper ? '' : c.attributes[k]))])),
  ].join('\n');
};
const title = (g) => (g.season ? `${g.name} ${g.season}` : g.name);
// The way GitHub makes an anchor from a heading.
const anchor = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
const block = (g) => `### ${title(g)}\n\n팀 OVR **${g.ovr}** · ${g.formation}\n\n![${title(g)} 선수 카드](players/${g.id}.png)\n\n${table(g.cards)}\n`;
const kinds = { club: '클럽', season: '시즌 클럽', nation: '국가대표' };
const sides = ko.groups.filter((g) => g.kind in kinds);
const cards = sides.flatMap((g) => g.cards);
const street = ko.groups.find((g) => g.kind === 'street');
const legends = ko.groups.find((g) => g.kind === 'legends');
const count = (t) => cards.filter((c) => c.tier === t).length;
const index = (kind) => {
  const list = sides.filter((g) => g.kind === kind).sort((a, b) => (kind === 'club' ? b.ovr - a.ovr : a.name.localeCompare(b.name, 'ko') || a.season.localeCompare(b.season)));
  return ['| 팀 | 연도 | 팀 OVR | 포메이션 | 최고 선수 |', '|---|---|---:|---|---|', ...list.map((g) => {
    const best = [...g.cards].sort((a, b) => b.ovr - a.ovr)[0];
    return `| [${g.name}](#${anchor(title(g))}) | ${g.season ?? '-'} | ${g.ovr} | ${g.formation} | ${best.name} ${best.ovr} |`;
  })].join('\n');
};

await writeFile('docs/PLAYERS.md', `# FIVE SIDE 선수 명단

선수 카드 ${cards.length}장과 동네 선수 ${street.cards.length}명입니다. 이름은 패러디이고, 외모와 능력치는 이 게임을 위해 정한 값입니다. 실제 선수의 공식 기록이 아닙니다.

| 등급 | 수 | OVR |
|---|---:|---|
${['legend', 'gold', 'silver', 'bronze'].map((t) => { const v = cards.filter((c) => c.tier === t).map((c) => c.ovr); return `| ${TIER[t]} | ${count(t)} | ${Math.min(...v)}~${Math.max(...v)} |`; }).join('\n')}
| 동네 | ${street.cards.length} | ${Math.min(...street.cards.map((c) => c.ovr))}~${Math.max(...street.cards.map((c) => c.ovr))} |

- 한 표에서 정렬하거나 검색하려면 [players.csv](players.csv)를 보세요.
- OVR은 포지션마다 중요한 능력치에 가중치를 준 값입니다. 팀컬러, 스폰서, 강화 보너스는 들어 있지 않습니다.
- PAC 속력 · SHO 슛 · PAS 패스 · DRI 드리블 · DEF 수비 · STA 체력 · AGI 민첩 · CMP 침착 · FTC 첫 터치 · WKF 약발 · REA 반응 · REF 반사 · HAN 핸들링 · POS 위치 선정

## 팀 목록

${Object.entries(kinds).map(([k, name]) => `**${name}**\n\n${index(k)}`).join('\n\n')}

## 레전드

![레전드 카드](players/legends.png)

${table(legends.cards, true)}

${Object.entries(kinds).map(([k, name]) => `## ${name}\n\n${sides.filter((g) => g.kind === k).map(block).join('\n')}`).join('\n')}
## 동네 선수

커리어를 시작하는 다섯 명(경동, 승민, 준혁, 지호, 레이)과, 런의 뽑기에서 만나는 선수들입니다.

![동네 선수 카드](players/DNG.png)

${table(street.cards)}

---

\`scripts/roster.mjs\`가 게임 데이터에서 만든 문서입니다. 능력치를 바꾸면 다시 실행하세요.
`);

const quote = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const kindOf = new Map(sides.flatMap((g) => g.cards.map((c) => [c.origin, kinds[g.kind]])));
await writeFile('docs/players.csv', [
  ['OVR', '등급', '선수', '영문', '구분', '소속', '연도', '번호', '포지션', '나라', '스타일', '주발', '키', ...[...FIELD, ...KEEPER].map((k) => k.toUpperCase()), '카드 번호'],
  ...[...cards, ...street.cards].sort((a, b) => b.ovr - a.ovr || a.name.localeCompare(b.name, 'ko')).map((c) => [
    c.ovr, TIER[c.tier], c.name, english.get(c.origin), kindOf.get(c.origin) ?? '동네', c.team, c.season ?? '', c.number, c.role, c.nation === null ? '' : country(c), c.style, c.foot === 'left' ? '왼발' : '오른발', c.height,
    ...FIELD.map((k) => c.attributes[k]), ...KEEPER.map((k) => (c.keeper ? c.attributes[k] : '')), c.origin,
  ]),
].map((r) => r.map(quote).join(',')).join('\n') + '\n');
const unknown = [...new Set(cards.map((c) => c.nation).filter((n) => n && !COUNTRY[n]))];
console.log(`${sides.length} sides, ${cards.length} cards, ${street.cards.length} locals${unknown.length ? `; no country name for ${unknown.join(', ')}` : ''}`);

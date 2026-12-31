import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'

const readme = new URL('./README.md', import.meta.url)
const start = '<!-- shot-check:begin -->'
const end = '<!-- shot-check:end -->'
const number = new Intl.NumberFormat('en-US')

function goals(rows, style) {
  const count = rows.reduce((total, row) => total + row[style].goal, 0)
  return `${count}/${rows.length} (${(100 * count / rows.length).toFixed(1)}%)`
}

export function updateReadme({ revision, rows }) {
  assert.equal(new Set(rows.map(row => row.seed)).size, rows.length)
  assert.ok(rows.every(row => Math.abs(row.normal.distance - row.finesse.distance) < 1e-8))
  const runId = process.env.GITHUB_RUN_ID
  const runLink = runId && /^\d+$/.test(runId)
    ? ` · [자동 실행 기록](https://github.com/Shawn01ee/five-side/actions/runs/${runId})`
    : ''
  const distances = [...new Set(rows.map(row => row.distance))]
  const difficulties = [['semiPro', '세미프로'], ['beginner', '입문']]
  const lines = [
    `엔진 기준 [\`${revision.slice(0, 7)}\`](https://github.com/Shawn01ee/five-side/commit/${revision}) · ${number.format(rows.length)}쌍 · ${number.format(rows.length * 2)}슛${runLink}`,
    '',
    '| 골대까지의 배치 거리 | 난이도 | 일반 슛 | 감아차기 |',
    '| --- | --- | ---: | ---: |',
  ]
  for (const distance of distances) {
    for (const [difficulty, label] of difficulties) {
      const group = rows.filter(row => row.distance === distance && row.difficulty === difficulty)
      assert.ok(group.length > 0)
      lines.push(`| ${distance}m | ${label} | ${goals(group, 'normal')} | ${goals(group, 'finesse')} |`)
    }
  }
  const caseRows = rows.filter(row => row.distance === 20 && row.difficulty === 'semiPro' &&
    row.keeperDepth === 0.8 && row.power === 0.7 && !row.pressured)
  assert.ok(caseRows.length > 0)
  lines.push('', `세미프로 20m, 수비 압박 없음, 키퍼 깊이 0.8m, 약 70% 충전에서 일반 슛 ${goals(caseRows, 'normal')}, 감아차기 ${goals(caseRows, 'finesse')}.`)
  const doc = readFileSync(readme, 'utf8')
  assert.equal(doc.split(start).length, 2)
  assert.equal(doc.split(end).length, 2)
  const left = doc.indexOf(start) + start.length
  const right = doc.indexOf(end)
  assert.ok(left < right)
  writeFileSync(readme, doc.slice(0, left) + '\n\n' + lines.join('\n') + '\n\n' + doc.slice(right))
}

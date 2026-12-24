import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { updateReadme } from './update-readme.mjs'
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads'
import { TeamCatalogue as teams, createMatch, PhysicsConfig, PlayerCommand } from './.engine/shot-engine.js'

const DT = PhysicsConfig.fixedTimeStep
const IDLE = new PlayerCommand()
const idle = { kind: 'ai', onAttach() {}, onDetach() {}, decide() { return IDLE.reset() } }
const distances = [12, 16, 20, 24]
const powers = [0.70, 1]
const keeperDepths = [0.8, 3.2]
const difficulties = ['semiPro','beginner']
const seedRepeats = 8
const seedStart = 2_100_000_001
assert.equal(teams.length, 8, 'Review the fixed roster pairing when the catalogue changes')

function scenario({ seed, team, distance, power, keeperDepth, pressured, difficulty }, finesse) {
  let edge = null
  let held = false
  const input = {
    isHeld: key => (key === 'shoot' && held) || (key === 'modifier' && finesse && held),
    wasPressed: key => key === 'shoot' && edge === 'press',
    wasReleased: key => key === 'shoot' && edge === 'release',
  }
  const directionMapper = { toPitch: (x, z, out) => out.set(x, z) }
  const { world, coordinator, pitch } = createMatch({
    home: teams[team],
    away: teams[(team + 3) % teams.length],
    human: { side: 'home', input, directionMapper }, difficulty, seed,
  })
  assert.equal(pitch.halfLength, 20)
  const shooter = world.players.find(p => p.side === 'home' && p.identity.role === 'PIV')
  const goalie = world.players.find(p => p.side === 'away' && p.isGoalkeeper)
  const defender = world.players.find(p => p.side === 'away' && !p.isGoalkeeper)
  assert.ok(shooter && goalie && defender)
  const x = pitch.halfLength - distance
  for (const player of world.players) {
    if (player === shooter || player === goalie) continue
    player.assignController(idle)
    player.placeAt(-16, -7.5 + player.id * 1.5, 0)
  }
  shooter.placeAt(x, 0, 0)
  goalie.placeAt(pitch.halfLength - keeperDepth, 0, Math.PI)
  if (pressured) defender.placeAt(x, -1.10, 0)
  coordinator.stageBall(x + 0.38, 0, shooter.id)
  coordinator.sys.switcher.switchTo(shooter.id)
  const originalDecide = goalie.controller.decide.bind(goalie.controller)
  let event = null, saves = 0, shot = null, kicks = 0, stop = false
  goalie.controller.decide = ctx => shot ? originalDecide(ctx) : IDLE.reset()
  const shooting = coordinator.sys.actions.shooting
  const execute = shooting.execute.bind(shooting)
  shooting.execute = (p, style, charge, aim, snapshot, time, aerial) => {
    assert.equal(p.id, shooter.id)
    assert.equal(style, finesse ? 'finesse' : 'normal')
    assert.ok(Math.abs(charge - power) < 0.02, String(charge))
    assert.ok(!shot)
    shot = { charge, fromX: world.ball.position.x, fromZ: world.ball.position.z, gkx: goalie.position.x }
    execute(p, style, charge, aim, snapshot, time, aerial)
  }
  coordinator.events.on('BallKicked', e => { if (e.playerId === shooter.id && e.kind === 'shot') kicks++ })
  coordinator.events.on('ShotSaved', () => { if (shot) saves++ })
  coordinator.events.on('BallOutOfPlay', () => { if (shot) stop = true })
  coordinator.events.on('GoalScored', e => {
    if (shot) event = { direct: e.scorerId === shooter.id && e.scoringSide === 'home' && !e.ownGoal, ownGoal: e.ownGoal }
    stop = true
  })
  coordinator.step(DT)
  edge = 'press'
  held = true
  coordinator.step(DT)
  edge = null
  const ticks = Math.round(power * 0.65 / DT)
  for (let i = 1; i < ticks; i++) coordinator.step(DT)
  held = false
  edge = 'release'
  coordinator.step(DT)
  edge = null
  for (let i = 0; i < Math.ceil(4 / DT) && !stop; i++) {
    coordinator.step(DT)
    if (shot && ['controlled', 'gkHeld'].includes(world.possession.state)) break
  }
  assert.equal(kicks, 1, JSON.stringify({ seed, team, distance, power, keeperDepth, pressured, difficulty, finesse }))
  assert.ok(shot)
  coordinator.stats.dispose()
  return { goal: Number(event?.direct === true), saves, distance: pitch.halfLength - shot.fromX,
           charge: shot.charge, shooter: shooter.identity.name, keeper: goalie.identity.name }
}

const scenarios = []
for (let team = 0; team < teams.length; team++)
  for (const distance of distances)
    for (const power of powers)
      for (const keeperDepth of keeperDepths)
        for (const pressured of [false,true])
          for (const difficulty of difficulties)
            for (let repeat = 0; repeat < seedRepeats; repeat++)
              scenarios.push({ seed: seedStart + scenarios.length, team, distance, power, keeperDepth, pressured, difficulty, repeat })

const row = s => ({ ...s, club: teams[s.team].abbreviation, normal: scenario(s, false), finesse: scenario(s, true) })
if (isMainThread) {
  if (process.argv.includes('--probe')) {
    const examples = [
      scenarios.find(s => s.distance === 20 && s.power === 0.70),
      scenarios.find(s => s.distance === 20 && s.power === 1 && s.pressured),
      scenarios.find(s => s.distance === 24 && s.power === 1 && s.keeperDepth === 3.2 && s.difficulty === 'beginner'),
    ]
    for (const s of examples) console.log(JSON.stringify(row(s)))
  } else {
    const count = Math.min(8, availableParallelism())
    const rows = (await Promise.all(Array.from({ length: count }, (_, i) => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { i, count } })
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', code => { if (code) reject(new Error('worker exit '+code)) })
    })))).flat().sort((a,b) => a.seed-b.seed)
    assert.equal(rows.length, scenarios.length)
    const revision = execFileSync('git', ['log', '-1', '--format=%H', '--', 'src', 'package-lock.json'], { encoding: 'utf8' }).trim()
    assert.match(revision, /^[0-9a-f]{40}$/)
    updateReadme({ revision, rows })
    console.log(`${rows.length} pairs, ${rows.length * 2} shots`)
  }
} else {
  const { i, count } = workerData
  parentPort.postMessage(scenarios.filter((_, ix) => ix % count === i).map(row))
}

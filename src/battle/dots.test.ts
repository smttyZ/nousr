import { describe, expect, it } from 'vitest'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import { kernelDot } from './dots'

const profile = loadEnemyProfile('generic-moc')

/** Inflicts DoTs only by hand. The kernel prices its 'DOT' ability at 1000 per 100%. */
const caster = (id: string): Kit => ({
  characterId: id,
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
})

function setup() {
  const battle = new Battle({
    members: ['kafka', 'swan'].map((key) => ({
      key,
      kit: caster(key),
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1000, def: 100, baseSpd: 100 },
      kernel: {
        unit: { characterId: key, lightConeId: 'none', eidolon: 0, superimposition: 1 },
        build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
      },
    })),
    policy: [],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: () => fakeResult({ DOT: [{ damage: 1000, scaling: 1 }] }) },
  })
  battle.dots.define('shock', { types: ['shock'], deal: kernelDot(battle, 'kafka', 'shock', () => 2.9) })
  battle.dots.define('arcana', { types: ['windShear', 'bleed', 'burn', 'shock'], deal: kernelDot(battle, 'swan', 'arcana', () => 2.4) })
  battle.dots.define('unpriced', { types: ['burn'] })
  const seen: EngineEvents['dotDealt'][] = []
  const credited: Array<[string, number]> = []
  battle.timeline.bus.on('dotDealt', (e) => seen.push(e))
  battle.timeline.bus.on('damageDealt', (e) => credited.push([e.attacker, e.damage]))
  const put = (id: string, source: string, chance = 1, enemy = 'enemy1') =>
    battle.applyDebuff({ id, target: enemy, source, chance, duration: { turns: 2, tick: 'turnStart' } })
  let serial = 0
  const startTurn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
  }
  return { battle, seen, credited, put, startTurn }
}

describe('Dots: the start of an enemy turn', () => {
  it('deals each DoT once, in the order applied, to that enemy only, credited to who inflicted it', () => {
    const t = setup()
    t.put('arcana', 'swan')
    t.put('shock', 'kafka')
    t.put('shock', 'kafka', 1, 'enemy2')
    t.startTurn('enemy1')
    expect(t.credited).toEqual([['swan', 2400], ['kafka', 2900]])
    expect(t.seen.map((e) => [e.enemy, e.id, e.reason, e.damage, e.by])).toEqual([
      ['enemy1', 'arcana', 'turn', 2400, undefined],
      ['enemy1', 'shock', 'turn', 2900, undefined],
    ])
  })

  it('deals the last instance before the countdown removes the debuff, and nothing on an ally turn', () => {
    const t = setup()
    t.put('shock', 'kafka')
    t.startTurn('kafka')
    expect(t.seen).toHaveLength(0)
    for (let i = 0; i < 3; i++) t.startTurn('enemy1')
    expect(t.seen).toHaveLength(2)
  })

  it('weights an uncertain DoT by its chance', () => {
    const t = setup()
    t.put('shock', 'kafka', 0.25)
    t.startTurn('enemy1')
    expect(t.seen[0]).toMatchObject({ chance: 0.25 })
    expect(t.seen[0]!.damage).toBeCloseTo(725, 9)
  })

  it('a DoT without modelled damage deals nothing and announces nothing', () => {
    const t = setup()
    t.put('unpriced', 'swan')
    t.startTurn('enemy1')
    expect([t.seen, t.credited]).toEqual([[], []])
  })
})

describe('Dots: detonation', () => {
  it('makes every DoT on the enemy deal a share now, whoever inflicted it, and leaves durations alone', () => {
    const t = setup()
    t.put('arcana', 'swan')
    t.put('shock', 'kafka')
    expect(t.battle.dots.detonate('enemy1', 0.75, 'kafka')).toBeCloseTo(0.75 * 5300, 9)
    expect(t.credited.map(([who, damage]) => [who, Math.round(damage)])).toEqual([['swan', 1800], ['kafka', 2175]])
    expect(t.seen.map((e) => [e.reason, e.share, e.by])).toEqual([['detonated', 0.75, 'kafka'], ['detonated', 0.75, 'kafka']])
    expect(t.battle.timeline.modifiers.get('enemy1', 'shock')!.turnsLeft).toBe(2)
    expect(t.battle.dots.detonate('enemy2', 0.75, 'kafka')).toBe(0)
    expect(() => t.battle.dots.detonate('enemy1', -1, 'kafka')).toThrow(/must not be negative/)
  })

  it('of one type: only the DoTs that count as it', () => {
    const t = setup()
    t.put('shock', 'kafka')
    t.put('arcana', 'swan')
    expect(t.battle.dots.detonate('enemy1', 1, 'kafka', 'burn')).toBe(2400)
    expect(t.battle.dots.detonate('enemy1', 1, 'kafka', 'shock')).toBe(5300)
    expect(t.seen.map((e) => [e.id, e.types.length])).toEqual([['arcana', 4], ['shock', 1], ['arcana', 4]])
  })

  it('a DoT that a reaction adds does not join the same detonation', () => {
    const t = setup()
    t.battle.timeline.bus.on('dotDealt', (e) => {
      if (e.id === 'shock') t.put('arcana', 'swan')
    })
    t.put('shock', 'kafka')
    t.battle.dots.detonate('enemy1', 1, 'kafka')
    expect(t.seen.map((e) => e.id)).toEqual(['shock'])
  })
})

describe('Dots: before an instance deals', () => {
  it('each instance is announced first, for every reason, and what a listener does then counts for it', () => {
    const t = setup()
    const order: string[] = []
    let vulnerable = 0
    t.battle.timeline.bus.on('dotDealing', (e) => {
      order.push(`before ${e.id} ${e.reason}`)
      vulnerable += 1
    })
    t.battle.timeline.bus.on('dotDealt', (e) => order.push(`after ${e.id} ${e.damage}`))
    t.battle.dots.define('counted', { types: ['burn'], deal: () => 100 * vulnerable })
    t.put('counted', 'kafka')
    t.startTurn('enemy1')
    t.battle.dots.detonate('enemy1', 1, 'swan')
    t.battle.dots.extra('enemy1', 'swan', 'more', 1, () => 100 * vulnerable, ['burn'])
    expect(order).toEqual(['before counted turn', 'after counted 100', 'before counted detonated', 'after counted 200', 'before more extra', 'after more 300'])
    expect(t.seen.at(-1)!.types).toEqual(['burn'])
  })
})

describe('Dots: counting', () => {
  it('counts expected DoTs and tells types apart; a plain debuff or an undebuffed enemy is none', () => {
    const t = setup()
    const { dots } = t.battle
    t.battle.applyDebuff({ id: 'def_down', target: 'enemy1', source: 'swan' })
    expect([dots.count('enemy1'), dots.chance('enemy1')]).toEqual([0, 0])
    t.put('shock', 'kafka', 0.5)
    t.put('unpriced', 'swan')
    expect(dots.count('enemy1')).toBeCloseTo(1.5, 12)
    expect([dots.chance('enemy1'), dots.chance('enemy1', 'shock'), dots.chance('enemy1', 'bleed')]).toEqual([1, 0.5, 0])
    t.put('arcana', 'swan')
    expect(dots.chance('enemy1', 'bleed')).toBe(1)
  })

  it('an extra instance is announced as such', () => {
    const t = setup()
    expect(t.battle.dots.extra('enemy1', 'swan', 'swan.splash', 1, () => 80)).toBe(80)
    expect(t.seen).toEqual([{ enemy: 'enemy1', id: 'swan.splash', types: [], source: 'swan', reason: 'extra', share: 1, chance: 1, damage: 80, by: 'swan' }])
  })

  it('refuses a second definition of one id, and one without a type', () => {
    const { battle } = setup()
    expect(() => battle.dots.define('shock', { types: ['shock'] })).toThrow(/already defined/)
    expect(() => battle.dots.define('new', { types: [] })).toThrow(/at least one type/)
  })
})

import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { DOT_TAKEN, Sampo, sampoScalings, WIND_SHEAR, WIND_SHEAR_E4 } from './sampo'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** 1,000 damage per 100% on every ability. */
const kernel: DamageKernel = {
  actionDamage() {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, DOT: hit, BREAK: [{ damage: 100 }] })
  },
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: 100,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
  kernel: { unit: { characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
})

function setup(options: { eidolon?: number, levels?: LevelView, enemyCount?: number } & Partial<BattleSetup> = {}) {
  const { eidolon = 0, levels, ...overrides } = options
  const members = [{ ...member('sa', Sampo, '1108', eidolon), ...(levels && { levels }) }, member('ally', Ally, 'ally')]
  const battle = new Battle({
    members,
    policy: [],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const dots: EngineEvents['dotDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('dotDealt', (d) => dots.push(d))
  const instance = battle.member('sa').instance
  const use = (name: string) => instance.actions[name]!.use()
  const ult = () => {
    battle.party.setEnergy('sa', 120)
    use('ultimate')
  }
  let serial = 1000
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.bus.emit('turnEnd', info)
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const enemy = battle.primary
  const stacks = () => instance.quantities!.wind_shear!() as number
  const held = (id: string) => battle.timeline.modifiers.get(enemy, `${id}:sa`)
  return { battle, instance, dealt, dots, use, ult, turn, enemy, stacks, held }
}

describe('Sampo actions', () => {
  it('Basic ATK: 100%, +20 energy, +1 Skill Point, three hits give three stacks for 4 turns', () => {
    const t = setup()
    t.use('basic')
    expect(t.dealt.map((d) => d.scaling)).toEqual([1])
    expect(t.battle.party.get('sa').energy).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.stacks()).toBeCloseTo(3, 12)
    expect(t.held(WIND_SHEAR)!.turnsLeft).toBe(4)
  })

  it('Skill on one enemy: 5 hits of 56%, 30 energy, stacks capped at 5', () => {
    const t = setup()
    t.use('skill')
    expect(t.dealt[0]!.scaling).toBeCloseTo(5 * 0.56, 12)
    expect(t.battle.party.get('sa').energy).toBe(30)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.stacks()).toBeCloseTo(5, 12)
    t.use('skill')
    expect(t.stacks()).toBeCloseTo(5, 12)
  })

  it('Skill on three enemies: the bounces split, each enemy\'s stacks at the chance it was hit', () => {
    const t = setup({ enemyCount: 3 })
    t.use('skill')
    // The primary: 1 + 4/3. The others: 4/3.
    expect(t.stacks()).toBeCloseTo(1 + 4 / 3, 12)
    const [left] = t.battle.adjacentEnemies(t.enemy)
    expect(t.battle.presence(left!, `${WIND_SHEAR}:sa`)).toBeCloseTo(1 - (2 / 3) ** 4, 12)
    expect(t.dealt.find((d) => d.enemy === left)!.scaling).toBeCloseTo((4 / 3) * 0.56, 12)
  })

  it('E1 adds a hit (and its energy); E3 and E5 raise the values', () => {
    const t = setup({ eidolon: 5 })
    t.use('skill')
    expect(t.dealt[0]!.scaling).toBeCloseTo(6 * 0.616, 12)
    expect(t.battle.party.get('sa').energy).toBe(36)
    t.use('basic')
    expect(t.dealt.at(-1)!.scaling).toBe(1.1)
    t.ult()
    expect(t.dealt.at(-1)!.scaling).toBeCloseTo(1.728, 12)
  })

  it('Ultimate: 160%, 5 + 10 energy, four stacks, then DoT taken for 2 turns', () => {
    const t = setup()
    t.ult()
    expect(t.dealt[0]!.scaling).toBe(1.6)
    expect(t.battle.party.get('sa').energy).toBe(15)
    expect(t.stacks()).toBeCloseTo(4, 12)
    expect(t.held(DOT_TAKEN)!.turnsLeft).toBe(2)
    expect(t.instance.attackerState(t.enemy).characterConditionals).toMatchObject({ targetDotTakenDebuff: true, skillExtraHits: 4, tickCoefficient: 1 })
    expect(t.instance.teammateState(t.battle.member('ally'), t.enemy).characterConditionals).toEqual({ targetDotTakenDebuff: true })
    t.turn(t.enemy)
    expect(t.held(DOT_TAKEN)!.turnsLeft).toBe(1)
    expect(t.held(DOT_TAKEN)!.duration!.tick).toBe('turnEnd')
    t.turn(t.enemy)
    expect(t.held(DOT_TAKEN)).toBeUndefined()
  })
})

describe('Wind Shear', () => {
  it('deals 52% a stack at the start of the enemy\'s turn and counts down at turn start', () => {
    const t = setup()
    t.use('basic')
    t.dealt.length = 0
    t.turn(t.enemy)
    expect(t.dealt.map((d) => d.scaling)).toEqual([expect.closeTo(3 * 0.52, 12)])
    expect(t.held(WIND_SHEAR)!.turnsLeft).toBe(3)
    expect(t.held(WIND_SHEAR)!.duration!.tick).toBe('turnStart')
  })

  it('gone after 4 turns, and the stacks start over', () => {
    const t = setup()
    t.use('basic')
    for (let i = 0; i < 4; i++) t.turn(t.enemy)
    expect(t.held(WIND_SHEAR)).toBeUndefined()
    expect(t.stacks()).toBe(0)
    t.use('basic')
    expect(t.stacks()).toBeCloseTo(3, 12)
  })

  it('E6 adds 15% a stack; E5 raises the multiple', () => {
    for (const [eidolon, each] of [[6, 0.572 + 0.15], [5, 0.572]] as const) {
      const t = setup({ eidolon })
      t.use('basic')
      t.dealt.length = 0
      t.turn(t.enemy)
      expect(t.dealt[0]!.scaling).toBeCloseTo(3 * each, 12)
    }
  })

  it('B1 locked: 3 turns; B2 locked: 5 energy from the Ultimate', () => {
    const table = loadLevelTable('1108', 0)!
    const levels = (lock: number) => {
      const l = maxLevels(table, 0)
      l.majorTraces[lock] = false
      return new LevelView(table, l, 0)
    }
    const b1 = setup({ levels: levels(0) })
    b1.use('basic')
    expect(b1.held(WIND_SHEAR)!.turnsLeft).toBe(3)
    const b2 = setup({ levels: levels(1) })
    b2.ult()
    expect(b2.battle.party.get('sa').energy).toBe(5)
  })
})

describe('traces, E4, technique, levels', () => {
  it('B3: 15% less damage from an enemy with Wind Shear, as it attacks', () => {
    const t = setup()
    const attack = () => t.battle.timeline.bus.emit('enemyAttack', { enemy: t.enemy, attack: 'a' })
    attack()
    expect(t.battle.party.damageTakenMultiplier('sa')).toBe(1)
    t.use('basic')
    attack()
    expect(t.battle.party.damageTakenMultiplier('sa')).toBeCloseTo(0.85, 12)
    expect(t.battle.party.damageTakenMultiplier('ally')).toBe(1)
  })

  it('E4: from 5 stacks a Skill hit deals 8% of the Wind Shear', () => {
    const t = setup({ eidolon: 4 })
    // 0 stacks before the first Skill: its 6 hits (E1) see 0, 1, 2, 3, 4, 5: one of them ruptures.
    t.use('skill')
    const e4 = () => t.dots.filter((d) => d.id === `${WIND_SHEAR_E4}:sa`)
    expect(e4()).toHaveLength(1)
    expect(e4()[0]!.damage).toBeCloseTo(1000 * 0.52 * 1.1 * 5 * 0.08 / 1.1 * (sampoScalings(4).dot / 0.52), 6)
    t.use('skill')
    expect(e4()).toHaveLength(7)
    const e3 = setup({ eidolon: 3 })
    e3.use('skill')
    e3.use('skill')
    expect(e3.dots).toEqual([])
  })

  it('E4 on several enemies: at the chance that enemy had 5 stacks', () => {
    const t = setup({ eidolon: 4, enemyCount: 3 })
    for (let i = 0; i < 3; i++) t.use('basic')
    t.dots.length = 0
    t.use('skill')
    const main = t.dots.filter((d) => d.enemy === t.enemy && d.id === `${WIND_SHEAR_E4}:sa`)
    expect(main[0]!.chance).toBe(1)
    expect(t.dots.some((d) => d.enemy !== t.enemy)).toBe(false)
  })

  it('technique delays every enemy by 25%', () => {
    const delayed: Array<[string, number]> = []
    const t = setup({ enemyCount: 3 })
    const original = t.battle.timeline.delay.bind(t.battle.timeline)
    t.battle.timeline.delay = (unit, amount) => {
      delayed.push([unit, amount])
      original(unit, amount)
    }
    t.instance.onBattleStart!({ techniques: false })
    expect(delayed).toEqual([])
    t.instance.onBattleStart!({ techniques: true })
    expect(delayed).toEqual(t.battle.enemies.ids.map((id) => [id, 0.25]))
  })

  it('below the maximum level: scaled multiples and the DoT-taken difference', () => {
    const table = loadLevelTable('1108', 0)!
    const l = maxLevels(table, 0)
    Object.assign(l.abilities, { basic: 1, skill: 1, ult: 1, talent: 1 })
    const t = setup({ levels: new LevelView(table, l, 0) })
    t.use('basic')
    expect(t.dealt[0]!.scaling).toBeCloseTo(0.5, 12)
    t.use('skill')
    expect(t.dealt[1]!.scaling).toBeCloseTo(5 * 0.28, 12)
    t.ult()
    expect(t.dealt.at(-1)!.scaling).toBeCloseTo(0.96, 12)
    expect(t.instance.attackerState(t.enemy).injectedBuffs).toEqual([
      expect.objectContaining({ stat: 'VULNERABILITY', damageType: 'DOT', value: expect.closeTo(0.2 - 0.3, 12) }),
    ])
    t.dealt.length = 0
    t.turn(t.enemy)
    expect(t.dealt[0]!.scaling).toBeCloseTo(5 * 0.2, 12)
  })
})

describe('E4 on a hit that only may land', () => {
  it('ruptures at that chance', () => {
    const t = setup({ eidolon: 4, enemyCount: 3 })
    for (let i = 0; i < 3; i++) t.use('basic')
    t.dots.length = 0
    t.use('skill')
    const chancesOf = t.dots.filter((d) => d.enemy === t.enemy && d.id === WIND_SHEAR_E4 + ':sa').map((d) => d.chance)
    expect(chancesOf).toEqual([1, ...Array(5).fill(expect.closeTo(1 / 3, 12))])
  })
})

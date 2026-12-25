import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { isDefDownState } from '../equipment/defDownStates'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { ARCANA, ARCANA_SPREAD, BlackSwan, blackSwanScalings, DEF_DOWN, EPIPHANY } from './blackSwan'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% on every ability; EHR as given. */
function makeKernel(requests: DamageRequest[], ehr: number): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(structuredClone(request))
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, DOT: hit, EXTRA: hit, BREAK: [{ damage: 100 }] }, { ...ZERO_STATS, EHR: ehr })
    },
  }
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: 100,
  create: () => ({ actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } }, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
  kernel: { unit: { characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
})

function setup(options: { eidolon?: number, ehr?: number, levels?: LevelView } & Partial<BattleSetup> = {}) {
  const { eidolon = 0, ehr = 1, levels, ...overrides } = options
  const requests: DamageRequest[] = []
  const members = [{ ...member('bs', BlackSwan, '1307', eidolon), ...(levels && { levels }) }, member('ally', Ally, 'ally')]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests, ehr),
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const dots: EngineEvents['dotDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('dotDealt', (d) => dots.push(d))
  const instance = battle.member('bs').instance
  const use = (name: string) => instance.actions[name]!.use()
  const ult = () => {
    battle.party.setEnergy('bs', 120)
    use('ultimate')
  }
  const start = (techniques = false) => instance.onBattleStart!({ techniques })
  let serial = 1000
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.bus.emit('turnEnd', info)
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const allyAttack = (targets: string[] = ['enemy2']) =>
    battle.performAction('ally', 'hit', 'basic', () => {
      for (const target of targets) battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'single', target, scaling: 1, hit: 0 }] })
    })
  /** Stacks on the primary target (enemy2). */
  const stacks = () => instance.quantities!.arcana!() as number
  /** The stacks on any enemy, from what a tiny detonation asks for (it adds a stack of its own afterwards). */
  const stacksOn = (enemy: string) => {
    const request = battle.timeline.modifiers.get(enemy, `${ARCANA}:bs`)
    if (!request) return 0
    const at = dealt.length
    battle.dots.detonate(enemy, 1e-9, 'ally')
    const hit = dealt.slice(at).find((d) => d.enemy === enemy)!
    return (hit.scaling / 1e-9 - blackSwanScalings(eidolon).dot) / blackSwanScalings(eidolon).perStack
  }
  const turnsOf = (id: string, enemy = 'enemy2') => battle.timeline.modifiers.get(enemy, `${id}:bs`)?.turnsLeft
  /** The last request the kernel got for `attacker`. */
  const asked = (attacker: string) => requests.filter((r) => r.attacker.characterId === attacker).at(-1)!
  return { battle, instance, dealt, dots, requests, use, ult, start, turn, allyAttack, stacks, stacksOn, turnsOf, asked }
}

const state = (t: ReturnType<typeof setup>, enemy = 'enemy2') => t.instance.attackerState(enemy)
const ally = (t: ReturnType<typeof setup>, enemy = 'enemy2') => t.instance.teammateState(t.battle.member('ally'), enemy)

describe('Black Swan actions', () => {
  it('Basic ATK: 100%, 20 energy, a Skill Point, 5 stacks and the DEF reduction', () => {
    const t = setup()
    t.use('basic')
    expect(t.dealt.map((d) => [d.enemy, d.scaling])).toEqual([['enemy2', 1]])
    expect(t.battle.party.get('bs').energy).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.stacks()).toBe(5)
    expect(t.turnsOf(DEF_DOWN)).toBe(3)
    expect(t.turnsOf(DEF_DOWN, 'enemy1')).toBeUndefined()
  })

  it('Skill: blast 90%, 30 energy, -1 Skill Point, DEF reduction and stacks on all three', () => {
    const t = setup()
    t.use('skill')
    expect(t.dealt.map((d) => d.scaling)).toEqual([0.9, 0.9, 0.9])
    expect(t.battle.party.get('bs').energy).toBe(30)
    expect(t.battle.skillPoints).toBe(2)
    for (const enemy of ['enemy1', 'enemy2', 'enemy3']) {
      expect(t.turnsOf(DEF_DOWN, enemy)).toBe(3)
      expect(t.stacksOn(enemy)).toBeCloseTo(5, 6)
    }
  })

  it('Ultimate: Epiphany before the damage, so the 5 stacks are 7.5; 120% to all; 5 energy left', () => {
    const t = setup()
    t.ult()
    expect(t.dealt.map((d) => d.scaling)).toEqual([1.2, 1.2, 1.2])
    expect(t.battle.party.get('bs').energy).toBe(5)
    expect(t.turnsOf(EPIPHANY)).toBe(2)
    expect(t.stacks()).toBe(7.5)
    // The Ultimate's own damage was priced inside Epiphany.
    expect(t.asked('1307').attacker.characterConditionals).toMatchObject({ epiphanyDebuff: true })
  })

  it('E3 / E5 multiples', () => {
    const t = setup({ eidolon: 5 })
    t.use('basic')
    t.use('skill')
    t.ult()
    expect([...new Set(t.dealt.map((d) => d.scaling))]).toEqual([1.1, 0.99, 1.296])
  })

  it('DEF reduction lasts 3 of the enemy\'s turns, counted at their end, and is in the DEF list', () => {
    const t = setup()
    t.use('basic')
    const modifier = t.battle.timeline.modifiers.get('enemy2', `${DEF_DOWN}:bs`)!
    expect(isDefDownState(modifier)).toBe(true)
    expect(modifier.duration!.tick).toBe('turnEnd')
    t.turn('enemy2')
    t.turn('enemy2')
    expect(t.turnsOf(DEF_DOWN)).toBe(1)
    t.turn('enemy2')
    expect(t.turnsOf(DEF_DOWN)).toBeUndefined()
  })
})

describe('Arcana', () => {
  it('deals 240% + 12% a stack at the enemy\'s turn start, 180% to adjacent, then halves', () => {
    const t = setup()
    t.use('basic')
    t.dealt.length = 0
    t.turn('enemy2')
    // 5 stacks: 2.4 + 0.6 = 3.0. Its own instance gives 1 (6), then halved: 3.
    expect(t.dealt.filter((d) => d.enemy === 'enemy2').map((d) => d.scaling)).toEqual([expect.closeTo(3, 12)])
    expect(t.dealt.filter((d) => d.enemy !== 'enemy2').map((d) => d.scaling)).toEqual([1.8, 1.8])
    expect(t.stacks()).toBe(3)
    // The adjacent hits are instances of DoT: a stack each.
    expect(t.stacksOn('enemy1')).toBeCloseTo(1, 6)
    expect(t.dots.filter((d) => d.id === `${ARCANA_SPREAD}:bs`)).toHaveLength(2)
  })

  it('only the enemy\'s own turn: an ally\'s turn deals nothing', () => {
    const t = setup()
    t.use('basic')
    t.dealt.length = 0
    t.turn('ally')
    expect(t.dealt).toEqual([])
  })

  it('is not halved in Epiphany, for 2 of the enemy\'s turns', () => {
    const t = setup()
    t.ult()
    t.turn('enemy2')
    // 7.5 stacks, its instance gives 1.5: 9, kept.
    expect(t.stacks()).toBeCloseTo(9, 12)
    t.turn('enemy2')
    expect(t.stacks()).toBeGreaterThan(9)
    const before = t.stacks()
    expect(t.turnsOf(EPIPHANY)).toBeUndefined()
    t.turn('enemy2')
    expect(t.stacks()).toBeCloseTo((before + 1) / 2, 12)
  })

  it('every DoT instance of anyone gives a stack, and it counts as all four states', () => {
    const t = setup()
    t.battle.dots.define('test.dot', { types: ['burn'], deal: () => 1 })
    t.battle.applyDebuff({ id: 'test.dot', target: 'enemy2', source: 'ally' })
    t.turn('enemy2')
    expect(t.stacks()).toBe(1)
    for (const type of ['windShear', 'bleed', 'burn', 'shock'] as const) expect(t.battle.dots.chance('enemy2', type)).toBe(1)
  })

  it('gives nothing while she is downed', () => {
    const t = setup()
    t.battle.party.takeDamage('bs', 2_000_000, 'enemy1')
    t.battle.dots.define('test.dot', { types: ['burn'], deal: () => 1 })
    t.battle.applyDebuff({ id: 'test.dot', target: 'enemy2', source: 'ally' })
    t.turn('enemy2')
    expect(t.stacks()).toBe(0)
  })

  it('counts the excess over 50 in the damage and removes it afterwards; E6 holds 80', () => {
    for (const [eidolon, cap] of [[0, 50], [6, 80]] as const) {
      const t = setup({ eidolon })
      // Basic ATKs: 5 stacks (E6: 10) each.
      for (let i = 0; i < 20; i++) t.use('basic')
      const had = t.stacks()
      expect(had).toBeGreaterThan(cap)
      t.dealt.length = 0
      t.turn('enemy2')
      const s = blackSwanScalings(eidolon)
      expect(t.dealt.find((d) => d.enemy === 'enemy2')!.scaling).toBeCloseTo(s.dot + s.perStack * had, 12)
      // The instance's stack (E6: 2) survives the removal, then halved.
      expect(t.stacks()).toBeCloseTo((cap + (eidolon >= 6 ? 2 : 1)) / 2, 12)
    }
  })

  it('a detonation gives a stack and removes the excess, without halving', () => {
    const t = setup()
    t.use('basic')
    t.battle.dots.detonate('enemy2', 0.5, 'ally')
    expect(t.stacks()).toBe(6)
    for (let i = 0; i < 20; i++) t.use('basic')
    t.battle.dots.detonate('enemy2', 0.5, 'ally')
    expect(t.stacks()).toBe(51)
  })
})

describe('traces and Eidolons', () => {
  it('B2: 1 stack and the DEF reduction on every enemy at the start', () => {
    const t = setup()
    t.start()
    expect(t.stacks()).toBe(1)
    expect(t.turnsOf(DEF_DOWN, 'enemy3')).toBe(3)
  })

  it('technique: one more stack; E2: 30 more (E6 doubles each)', () => {
    const tech = setup()
    tech.start(true)
    expect(tech.stacks()).toBe(2)
    const e2 = setup({ eidolon: 2 })
    e2.start()
    expect(e2.stacks()).toBe(31)
    const e6 = setup({ eidolon: 6 })
    e6.start()
    expect(e6.stacks()).toBe(62)
  })

  it('locked majors: no attack stacks (B1), no start or DEF reduction from Basic ATK (B2), no DMG buff (B3)', () => {
    const table = loadLevelTable('1307', 1)!
    const levels = (lock: number) => {
      const l = maxLevels(table, 0)
      l.majorTraces[lock] = false
      return new LevelView(table, l, 0)
    }
    const b1 = setup({ levels: levels(0) })
    b1.use('basic')
    expect(b1.stacks()).toBe(0)
    const b2 = setup({ levels: levels(1) })
    b2.start()
    b2.use('basic')
    expect(b2.stacks()).toBe(5)
    expect(b2.turnsOf(DEF_DOWN)).toBeUndefined()
    const b3 = setup({ levels: levels(2) })
    expect(state(b3).characterConditionals).toMatchObject({ ehrToDmgBoost: false })
    expect(ally(b3).characterConditionals).toMatchObject({ ehrToDmgBoost: false })
  })

  it('B3 gives teammates her live Effect Hit Rate, at most 120%, only while she stands', () => {
    const t = setup({ ehr: 0.9 })
    t.use('basic')
    expect(ally(t).characterConditionals).toMatchObject({ ehrToDmgBoost: true, combatEhr: 0.9 })
    const high = setup({ ehr: 2 })
    high.start()
    expect(ally(high).characterConditionals).toMatchObject({ combatEhr: 1.2 })
    high.battle.party.takeDamage('bs', 2_000_000, 'enemy1')
    expect(ally(high).characterConditionals).toMatchObject({ ehrToDmgBoost: false })
  })

  it('the switches follow the enemy', () => {
    const t = setup()
    expect(state(t).characterConditionals).toMatchObject({ skillDefShred: false, epiphanyDebuff: false, e1ResReduction: false, arcanaStacks: 1, tickCoefficient: 1 })
    t.use('basic')
    t.ult()
    expect(state(t).characterConditionals).toMatchObject({ skillDefShred: true, epiphanyDebuff: true, e1ResReduction: true, arcanaStacks: 12.5 })
    expect(ally(t).characterConditionals).toMatchObject({ skillDefShred: true, epiphanyDebuff: true })
  })

  it('E1 without Arcana: only the attacker\'s element, from the matching DoT', () => {
    const burn = (element: 'burn' | 'shock', eidolon = 1) => {
      const t = setup({ eidolon })
      t.battle.dots.define('test.dot', { types: [element], deal: () => 1 })
      t.battle.applyDebuff({ id: 'test.dot', target: 'enemy2', source: 'ally' })
      return ally(t).injectedBuffs
    }
    expect(burn('shock')).toEqual([expect.objectContaining({ stat: 'RES_PEN', value: 0.25, target: 'team' })])
    expect(burn('burn')).toEqual([])
    expect(burn('shock', 0)).toEqual([])
  })

  it('E4: 8 energy at the turn start of each enemy in Epiphany, none without', () => {
    const t = setup({ eidolon: 4 })
    t.turn('enemy2')
    expect(t.battle.party.get('bs').energy).toBe(0)
    t.ult()
    t.turn('enemy2')
    t.turn('enemy1')
    expect(t.battle.party.get('bs').energy).toBe(5 + 16)
    const e3 = setup({ eidolon: 3 })
    e3.ult()
    e3.turn('enemy2')
    expect(e3.battle.party.get('bs').energy).toBe(5)
  })

  it('E6: a teammate\'s attack gives each enemy hit one stack (with E6\'s extra), once per action', () => {
    const t = setup({ eidolon: 6 })
    t.allyAttack(['enemy2', 'enemy2'])
    expect(t.stacks()).toBe(2)
    t.allyAttack(['enemy2'])
    expect(t.stacks()).toBe(4)
    expect(t.stacksOn('enemy1')).toBe(0)
    const e5 = setup({ eidolon: 5 })
    e5.allyAttack()
    expect(e5.stacks()).toBe(0)
  })

  it('below the maximum level: scaled multiples and injected differences', () => {
    const table = loadLevelTable('1307', 1)!
    const l = maxLevels(table, 0)
    Object.assign(l.abilities, { basic: 1, skill: 1, ult: 1, talent: 1 })
    const t = setup({ levels: new LevelView(table, l, 0) })
    t.use('basic')
    expect(t.dealt[0]!.scaling).toBeCloseTo(table.abilities.basic!.skills['1130701']!.levels[0]![0]!, 12)
    t.ult()
    const value = (key: 'skill' | 'ult', id: string, param: number) => table.abilities[key]!.skills[id]!.levels[0]![param]!
    expect(state(t).injectedBuffs).toEqual([
      expect.objectContaining({ stat: 'DEF_PEN', value: expect.closeTo(value('skill', '1130702', 3) - 0.208, 9) }),
      expect.objectContaining({ stat: 'VULNERABILITY', value: expect.closeTo(value('ult', '1130703', 2) - 0.25, 9) }),
    ])
    t.dealt.length = 0
    t.turn('enemy2')
    const talent = table.abilities.talent!.skills['1130704']!.levels[0]!
    const main = t.dealt.find((d) => d.enemy === 'enemy2')!
    expect(main.scaling).toBeCloseTo(talent[0]! + talent[2]! * 12.5, 9)
    expect(t.dealt.find((d) => d.enemy === 'enemy1')!.scaling).toBeCloseTo(talent[4]!, 9)
  })
})

describe('timing and chance pins', () => {
  it('the Ultimate puts the DEF reduction back after it has run out, and Epiphany counts down at turn end', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    for (let i = 0; i < 4; i++) t.turn('enemy2')
    expect(t.turnsOf(DEF_DOWN)).toBeUndefined()
    t.ult()
    expect(t.turnsOf(DEF_DOWN)).toBe(3)
    expect(t.battle.timeline.modifiers.get('enemy2', EPIPHANY + ':bs')!.duration!.tick).toBe('turnEnd')
    expect(t.battle.timeline.modifiers.get('enemy2', DEF_DOWN + ':bs')!.duration!.tick).toBe('turnEnd')
  })

  it('a DoT instance that only happens with a chance gives its stack at that chance', () => {
    const t = setup()
    t.battle.dots.extra('enemy2', 'ally', 'other.dot', 0.5, () => 0)
    expect(t.battle.presence('enemy2', ARCANA + ':bs')).toBeCloseTo(0.5, 12)
    expect(t.stacks()).toBeCloseTo(0.5, 12)
  })
})

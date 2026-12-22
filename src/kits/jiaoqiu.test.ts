import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { ASHEN_ROAST } from '../equipment/dotStates'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { Acheron } from './acheron'
import { Jiaoqiu, jiaoqiuScalings } from './jiaoqiu'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% ATK on every ability. */
function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, DOT: hit, FUA: hit, BREAK: [{ damage: 100 }] })
    },
  }
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: 0,
  create: () => ({ actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } }, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0, baseSpd = 1): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
})

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  acheron?: boolean
  levels?: LevelView
}

function setup(options: Options = {}) {
  const { eidolon = 0, acheron = false, levels, ...overrides } = options
  const requests: DamageRequest[] = []
  const jq = { ...member('jq', Jiaoqiu, '1218', eidolon), ...(levels && { levels }) }
  const members = [jq, acheron ? member('ach', Acheron, '1308') : member('ally', Ally, 'ally')]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const instance = battle.member('jq').instance
  const use = (name: string) => instance.actions[name]!.use()
  const ult = () => {
    battle.party.setEnergy('jq', 100)
    use('ultimate')
  }
  const held = (enemy: string) => battle.timeline.modifiers.get(enemy, `${ASHEN_ROAST}:jq`)
  const stacks = () => battle.enemies.ids.map((id) => held(id)?.stacks ?? 0)
  let serial = 1000
  /** One turn of `unit` as the timeline runs it: turnStart, countdown, the action (enemies attack), turnEnd, countdown. */
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    if (battle.enemies.has(unit)) battle.enemies.takeTurn(info)
    battle.timeline.bus.emit('turnEnd', info)
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const zone = () => instance.quantities!.zone_active!() as boolean
  const triggersLeft = () => instance.quantities!.zone_triggers_left!() as number
  return { battle, dealt, actions, requests, instance, use, ult, held, stacks, turn, zone, triggersLeft }
}

const byAbility = (dealt: EngineEvents['damageDealt'][], ability: string) => dealt.filter((d) => d.ability === ability)

describe('Jiaoqiu: values from the in-game text', () => {
  it('E0', () => {
    expect(jiaoqiuScalings(0)).toEqual({ basic: 1, skillMain: 1.5, skillAdjacent: 0.9, ult: 1, zoneVulnerability: 0.15, roastVulnerability: 0.15, roastStep: 0.05, dot: 1.8 })
  })
  it('E3 raises the Skill and Basic ATK, E5 the Ultimate and Talent', () => {
    expect(jiaoqiuScalings(3)).toEqual({ ...jiaoqiuScalings(0), basic: 1.1, skillMain: 1.65, skillAdjacent: 0.99 })
    expect(jiaoqiuScalings(5)).toEqual({ basic: 1.1, skillMain: 1.65, skillAdjacent: 0.99, ult: 1.08, zoneVulnerability: 0.162, roastVulnerability: 0.165, roastStep: 0.055, dot: 1.98 })
  })
})

describe('Jiaoqiu: Basic ATK and Skill', () => {
  it('Basic: 100% on the primary, +1 skill point, +20 energy, 30 toughness, 1 stack after the hit', () => {
    const t = setup()
    t.use('basic')
    expect(t.dealt.map((d) => [d.enemy, d.ability, d.scaling])).toEqual([['enemy2', 'BASIC', 1]])
    expect([t.battle.skillPoints, t.battle.party.get('jq').energy]).toEqual([4, 20])
    expect(t.battle.enemies.toughness('enemy2')).toBe(profile.toughness - 30)
    expect(t.stacks()).toEqual([0, 1, 0])
    // The hit is priced before its own stack.
    expect(t.requests[0]!.attacker.characterConditionals).toMatchObject({ ashenRoastStacks: 0 })
  })

  it('Skill: 150% / 90% blast, -1 skill point, +30 energy, 60 / 30 toughness; primary 2 stacks (Skill and Talent), adjacent 1', () => {
    const t = setup()
    t.use('skill')
    expect(t.dealt.map((d) => d.scaling)).toEqual([0.9, 1.5, 0.9])
    expect([t.battle.skillPoints, t.battle.party.get('jq').energy]).toEqual([2, 30])
    expect(t.battle.enemies.ids.map((id) => profile.toughness - t.battle.enemies.toughness(id))).toEqual([30, 60, 30])
    expect(t.stacks()).toEqual([1, 2, 1])
    expect(t.actions[0]!.debuffed.sort()).toEqual(['enemy1', 'enemy2', 'enemy3'])
  })

  it('cannot Skill without a skill point, or Ultimate below 100 energy', () => {
    const t = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    expect(t.instance.actions.skill!.canUse()).toBe(false)
    t.battle.party.setEnergy('jq', 99)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('jq', 100)
    expect(t.instance.actions.ultimate!.canUse()).toBe(true)
  })

  it('E1: the Talent applies 2; the Skill\'s own stack stays 1', () => {
    const t = setup({ eidolon: 1 })
    t.use('skill')
    expect(t.stacks()).toEqual([2, 3, 2])
    t.use('basic')
    expect(t.stacks()).toEqual([2, 5, 2])
  })

  it('cap 5, and 9 at E6', () => {
    for (const [eidolon, cap] of [[0, 5], [5, 5], [6, 9]] as const) {
      const t = setup({ eidolon })
      for (let i = 0; i < 10; i++) t.use('basic')
      expect(t.stacks()[1], `E${eidolon}`).toBe(cap)
    }
  })
})

describe('Jiaoqiu: Ashen Roast duration and DoT', () => {
  it('ticks at the start of the enemy turn for 180% ATK, twice for one application, unattributed and toughness-free', () => {
    const t = setup()
    t.use('basic')
    const toughness = t.battle.enemies.toughness('enemy2')
    t.turn('enemy1')
    expect(byAbility(t.dealt, 'DOT')).toHaveLength(0)
    t.turn('enemy2')
    t.turn('enemy2')
    t.turn('enemy2')
    expect(byAbility(t.dealt, 'DOT').map((d) => [d.enemy, d.scaling, d.damage])).toEqual([['enemy2', 1.8, 1800], ['enemy2', 1.8, 1800]])
    expect(t.held('enemy2')).toBeUndefined()
    expect(t.battle.enemies.toughness('enemy2')).toBe(toughness)
  })

  it('counts down at the start of the enemy turn: the last tick lands, then the debuff is gone before that turn ends', () => {
    const t = setup()
    const duringAttack: boolean[] = []
    t.battle.timeline.bus.on('enemyAttack', () => duringAttack.push(t.held('enemy2') !== undefined))
    t.use('basic')
    t.turn('enemy2')
    t.turn('enemy2')
    expect(duringAttack).toEqual([true, false])
  })

  it('every application refreshes the 2 turns', () => {
    const t = setup()
    t.use('basic')
    t.turn('enemy2')
    t.use('basic')
    t.turn('enemy2')
    expect(t.held('enemy2')?.turnsLeft).toBe(1)
    expect(t.stacks()[1]).toBe(2)
  })

  it('the DoT attack is marked additional, so no one reads it as an ally attacking', () => {
    const t = setup()
    const flags: (boolean | undefined)[] = []
    t.battle.timeline.bus.on('attackResolved', (a) => {
      if (a.ability === 'DOT') flags.push(...a.parts.map((p) => p.additional))
    })
    t.use('basic')
    t.turn('enemy2')
    expect(flags).toEqual([true])
  })

  it('E2: +300% of ATK; E5: 198%', () => {
    for (const [eidolon, scaling] of [[2, 4.8], [5, 4.98]] as const) {
      const t = setup({ eidolon })
      t.use('basic')
      t.turn('enemy2')
      expect(byAbility(t.dealt, 'DOT')[0]!.scaling).toBeCloseTo(scaling, 12)
    }
  })
})

describe('Jiaoqiu: Ultimate', () => {
  it('costs 100, then +5; 100% to all with 60 toughness', () => {
    const t = setup()
    t.ult()
    expect(t.battle.party.get('jq').energy).toBe(5)
    expect(t.dealt.map((d) => d.scaling)).toEqual([1, 1, 1])
    expect(t.battle.enemies.ids.map((id) => profile.toughness - t.battle.enemies.toughness(id))).toEqual([60, 60, 60])
  })

  it('levels every enemy to the highest count before its own hit adds one, and prices the hit on the levelled stacks in the Zone', () => {
    const t = setup()
    t.use('skill')
    t.use('basic') // 1 / 3 / 1
    t.requests.length = 0
    t.ult()
    expect(t.stacks()).toEqual([4, 4, 4])
    const priced = t.requests.filter((r) => r.attacker.characterId === '1218').at(-1)!
    expect(priced.attacker.characterConditionals).toMatchObject({ ashenRoastStacks: 3, ultFieldActive: true })
  })

  it('with nothing on the field, levelling does nothing and the hit adds 1 (2 at E1)', () => {
    const t = setup()
    t.ult()
    expect(t.stacks()).toEqual([1, 1, 1])
    const e1 = setup({ eidolon: 1 })
    e1.ult()
    expect(e1.stacks()).toEqual([2, 2, 2])
  })
})

describe('Jiaoqiu: the Zone', () => {
  it('lasts 3 of his turn starts', () => {
    const t = setup()
    t.ult()
    t.turn('jq')
    t.turn('jq')
    expect(t.zone()).toBe(true)
    t.turn('jq')
    expect(t.zone()).toBe(false)
  })

  it('an enemy that acts gets 1 stack, once per turn; nothing without the Zone', () => {
    const t = setup({ eidolon: 1 })
    t.turn('enemy1')
    expect(t.stacks()).toEqual([0, 0, 0])
    t.ult()
    t.turn('enemy1')
    // 2 from the E1 Ultimate, 1 from the Zone (E1 adds nothing to it).
    expect(t.stacks()[0]).toBe(3)
    t.battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack: 'x' })
    expect(t.stacks()[0]).toBe(3)
    t.turn('enemy1')
    expect(t.stacks()[0]).toBe(4)
  })

  it('triggers at most 6 times per Ultimate, and the Ultimate resets the count', () => {
    const t = setup()
    t.ult()
    for (let i = 0; i < 2; i++) for (const id of t.battle.enemies.ids) t.turn(id)
    expect(t.triggersLeft()).toBe(0)
    const before = t.stacks()
    t.turn('enemy1')
    expect(t.stacks()[0]).toBeLessThanOrEqual(before[0]!)
    expect(t.actions.filter((a) => a.action === 'zone_ashen_roast')).toHaveLength(6)
    t.ult()
    expect(t.triggersLeft()).toBe(6)
  })

  it('a frozen enemy does not act, so does not trigger it', () => {
    const t = setup()
    t.ult()
    t.battle.enemies.freeze('enemy1')
    t.turn('enemy1')
    expect(t.triggersLeft()).toBe(6)
  })

  it('is dispelled when he is downed', () => {
    const t = setup()
    t.ult()
    t.battle.timeline.bus.emit('unitDowned', { unit: 'ally', at: 0 })
    expect(t.zone()).toBe(true)
    t.battle.timeline.bus.emit('unitDowned', { unit: 'jq', at: 0 })
    expect(t.zone()).toBe(false)
  })
})

describe('Jiaoqiu: kernel state', () => {
  it('himself and as a teammate: the enemy\'s stacks and the Zone; the EHR trace and E2 only for himself', () => {
    const t = setup()
    t.use('skill')
    const own = t.instance.attackerState('enemy2')
    expect(own.characterConditionals).toEqual({ ashenRoastStacks: 2, ultFieldActive: false, e1DmgBoost: true, e6ResShred: true, ehrToAtkBoost: true, e2Dot: true })
    const mate = t.instance.teammateState(t.battle.member('ally'), 'enemy1')
    expect(mate.characterConditionals).toEqual({ ashenRoastStacks: 1, ultFieldActive: false, e1DmgBoost: true, e6ResShred: true })
    expect([own.injectedBuffs, mate.injectedBuffs]).toEqual([[], []])
    t.ult()
    expect(t.instance.teammateState(t.battle.member('ally'), 'enemy1').characterConditionals).toMatchObject({ ultFieldActive: true })
  })

  it('below max level (K15a): multiples scale, buffs are corrected, a locked Hearth Kindle is off', () => {
    const table = loadLevelTable('1218', 0)!
    const levels = maxLevels(table, 0)
    levels.abilities = { basic: 1, skill: 1, ult: 1, talent: 1 }
    levels.majorTraces = [false, false, true]
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.instance.onBattleStart!({ techniques: false })
    expect(t.battle.party.get('jq').energy).toBe(0) // Pyre Cleanse locked
    t.use('skill')
    t.use('basic')
    expect(t.dealt.map((d) => d.scaling)).toEqual([0.45, 0.75, 0.45, 0.5].map((x) => expect.closeTo(x, 12)))
    t.ult()
    const own = t.instance.attackerState('enemy2')
    expect(own.characterConditionals).toMatchObject({ ehrToAtkBoost: false })
    // 4 stacks: level 1 is 7.5% + 3 x 2.5% = 15% where Fribbels applied 15% + 3 x 5% = 30%. Zone: 9% - 15%.
    expect(own.injectedBuffs).toEqual([
      expect.objectContaining({ stat: 'VULNERABILITY', target: 'team', value: expect.closeTo(-0.15, 9) }),
      expect.objectContaining({ stat: 'VULNERABILITY', target: 'team', damageType: 'ULT', value: expect.closeTo(-0.06, 9) }),
    ])
    t.dealt.length = 0
    t.turn('enemy1')
    expect(byAbility(t.dealt, 'DOT')[0]!.scaling).toBeCloseTo(0.9, 12)
    expect(t.dealt.filter((d) => d.ability === 'ULT')).toHaveLength(0)
  })
})

describe('Jiaoqiu: battle start', () => {
  it('Pyre Cleanse: 15 energy. The technique: 1 stack each (E1 adds nothing), only with techniques on', () => {
    const t = setup({ eidolon: 1 })
    t.instance.onBattleStart!({ techniques: false })
    expect(t.battle.party.get('jq').energy).toBe(15)
    expect(t.stacks()).toEqual([0, 0, 0])
    const on = setup({ eidolon: 1 })
    on.instance.onBattleStart!({ techniques: true })
    expect(on.stacks()).toEqual([1, 1, 1])
    expect(on.actions).toEqual([])
  })
})

describe('Jiaoqiu with Acheron in one battle', () => {
  const dream = (t: ReturnType<typeof setup>) => t.battle.member('ach').instance.quantities!.slashed_dream!() as number

  it('each of his actions, and each Zone trigger, gives her one Slashed Dream; the DoT and technique none', () => {
    const t = setup({ acheron: true })
    t.instance.onBattleStart!({ techniques: true })
    expect(dream(t)).toBe(0)
    t.use('basic')
    expect(dream(t)).toBe(1)
    t.use('skill')
    expect(dream(t)).toBe(2)
    t.turn('enemy1') // DoT only, no Zone yet
    expect(byAbility(t.dealt, 'DOT')).toHaveLength(1)
    expect(dream(t)).toBe(2)
    t.ult()
    expect(dream(t)).toBe(3)
    t.turn('enemy1')
    expect(dream(t)).toBe(4)
    expect(t.actions.at(-1)).toMatchObject({ actor: 'jq', action: 'zone_ashen_roast', kind: 'followUp', debuffed: ['enemy1'], enemiesHit: [] })
  })

  it('a refresh at the cap still counts', () => {
    const t = setup({ acheron: true })
    for (let i = 0; i < 7; i++) t.use('basic')
    expect(dream(t)).toBe(7)
  })

  it('a whole battle on the timeline runs with both', () => {
    const jq = member('jq', Jiaoqiu, '1218', 0, 140)
    const ach = member('ach', Acheron, '1308', 0, 101)
    const t = setup({ acheron: true })
    const battle = new Battle({
      members: [jq, ach],
      policy: [{ unit: 'jq', use: 'ultimate', when: [] }, { unit: 'jq', use: 'skill', when: [] }, { unit: 'jq', use: 'basic', when: [] }, { unit: 'ach', use: 'basic', when: [] }],
      profile,
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 5,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel: makeKernel(t.requests),
    })
    const result = battle.run()
    expect(result.damageByAbility.jq!.DOT).toBeGreaterThan(0)
    expect(result.actions.filter((a) => a.action === 'zone_ashen_roast').length).toBeGreaterThan(0)
    const total = result.actions.reduce((sum, a) => sum + a.damage, result.unattributedDamage)
    expect(total).toBeCloseTo(result.totalDamage, 6)
  })
})

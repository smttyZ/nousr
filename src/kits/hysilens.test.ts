import { describe, expect, it } from 'vitest'
import { onSummonTurn } from '../battle/testing'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { Hysilens, hysilensScalings, SKILL_VULN, stateId, STATE_TYPES, ZONE_DEF, ZONE_DOT } from './hysilens'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% ATK on every ability; ATK 3,000 and the given EHR. */
function makeKernel(requests: DamageRequest[], ehr = 1.2): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(structuredClone(request))
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult(
        { BASIC: hit, SKILL: hit, ULT: hit, DOT: [...hit, ...hit, ...hit, ...hit, ...hit], FUA: hit, EXTRA: hit, BREAK: [{ damage: 100 }] },
        { ...ZERO_STATS, ATK: 3000, EHR: ehr },
      )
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

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  ehr?: number
  levels?: LevelView
  enemyHp?: number
}

function setup(options: Options = {}) {
  const { eidolon = 0, ehr, levels, enemyHp, ...overrides } = options
  const requests: DamageRequest[] = []
  const hy = { ...member('hy', Hysilens, '1410', eidolon), ...(levels && { levels }) }
  const members = [hy, member('ally', Ally, 'ally'), member('cy', Ally, '1415')]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile: enemyHp === undefined ? profile : { ...profile, hp: enemyHp },
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests, ehr),
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const dots: EngineEvents['dotDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('dotDealt', (d) => dots.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const instance = battle.member('hy').instance
  const use = (name: string) => instance.actions[name]!.use()
  const ult = () => {
    battle.party.setEnergy('hy', 110)
    use('ultimate')
  }
  let serial = 1000
  /** One turn of `unit` as the timeline runs it: turnStart, countdown, the action, turnEnd, countdown. */
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    if (battle.enemies.has(unit)) battle.enemies.takeTurn(info)
    battle.timeline.bus.emit('turnEnd', info)
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  /** An ally attack of one single hit per enemy named, one attack call each. */
  const allyAttack = (targets: string[] = ['enemy2'], actor = 'ally', kind: 'basic' | 'trigger' = 'basic') =>
    battle.performAction(actor, 'hit', kind, () => {
      for (const target of targets) battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'single', target, scaling: 1, hit: 0 }] })
    })
  const held = (enemy: string, id: string) => battle.timeline.modifiers.get(enemy, id)
  const presence = (enemy = 'enemy2', copy = false) => STATE_TYPES.map((t) => held(enemy, stateId(t, 'hy', copy))?.chance ?? 0)
  const count = (enemy = 'enemy2') => presence(enemy).reduce((a, b) => a + b, 0)
  const zone = () => instance.quantities!.zone_active!() as boolean
  const zoneHits = () => dots.filter((d) => d.id === `${ZONE_DOT}:hy`)
  return { battle, dealt, dots, actions, requests, instance, use, ult, turn, allyAttack, held, presence, count, zone, zoneHits }
}

/** A plain DoT of the ally's, always there, for feeding the Zone. */
function addDots(t: ReturnType<typeof setup>, enemy: string, n: number) {
  for (let i = 0; i < n; i++) {
    const id = `test.dot${i}`
    t.battle.dots.define(id, { types: ['burn'], deal: () => 1 })
    t.battle.applyDebuff({ id, target: enemy, source: 'ally' })
  }
}
const noB1 = () => {
  const table = loadLevelTable('1410', 0)!
  const levels = maxLevels(table, 0)
  levels.majorTraces = [false, true, true]
  return new LevelView(table, levels, 0)
}

describe('Hysilens: values from the in-game text', () => {
  it('E0, E3, E5, E6', () => {
    expect(hysilensScalings(0)).toEqual({ basic: 1, skill: 1.4, vuln: 0.2, ult: 2, defDown: 0.25, zoneDot: 0.8, state: 0.25 })
    expect(hysilensScalings(3)).toEqual({ ...hysilensScalings(0), basic: 1.1, ult: 2.16, defDown: 0.27, zoneDot: 0.88 })
    expect(hysilensScalings(5)).toEqual({ basic: 1.1, skill: 1.54, vuln: 0.22, ult: 2.16, defDown: 0.27, zoneDot: 0.88, state: 0.275 })
    expect(hysilensScalings(6).zoneDot).toBeCloseTo(1.08, 12)
  })
})

describe('Hysilens: Basic ATK and Skill', () => {
  it('Basic: 100% on the primary, +1 skill point, +20 energy, 30 toughness, and the state on before the hit', () => {
    const t = setup()
    t.use('basic')
    expect(t.dealt.map((d) => [d.enemy, d.ability, d.scaling])).toEqual([['enemy2', 'BASIC', 1]])
    expect([t.battle.skillPoints, t.battle.party.get('hy').energy]).toEqual([4, 20])
    expect(t.battle.enemies.toughness('enemy2')).toBe(profile.toughness - 30)
    expect(t.presence()).toEqual([0.25, 0.25, 0.25, 0.25])
    expect(t.presence('enemy1')).toEqual([0, 0, 0, 0])
    expect(t.actions[0]!.debuffChance.enemy2).toBe(1)
  })

  it('the state is on the enemy when her hit is dealt', () => {
    const t = setup()
    const seen: number[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.count()))
    t.use('basic')
    expect(seen).toEqual([1])
  })

  it('Skill: DMG taken +20% on all before 140% AoE, -1 skill point, +30 energy, 30 toughness each', () => {
    const t = setup({ levels: noB1() })
    t.use('skill')
    expect(t.dealt.map((d) => d.scaling)).toEqual([1.4, 1.4, 1.4])
    expect([t.battle.skillPoints, t.battle.party.get('hy').energy]).toEqual([2, 30])
    expect(t.battle.enemies.ids.map((id) => profile.toughness - t.battle.enemies.toughness(id))).toEqual([30, 30, 30])
    expect(t.requests[0]!.attacker.characterConditionals).toMatchObject({ skillVulnerability: true, ultZone: false })
    expect(t.battle.enemies.ids.map((id) => t.count(id))).toEqual([1, 1, 1])
  })

  it('the vulnerability lasts 3 enemy turns, counted at turn end', () => {
    const t = setup({ levels: noB1() })
    t.use('skill')
    const up = () => t.held('enemy2', `${SKILL_VULN}:hy`) !== undefined
    const during: boolean[] = []
    t.battle.timeline.bus.on('enemyAttack', () => during.push(up()))
    for (let i = 0; i < 3; i++) t.turn('enemy2')
    expect(during).toEqual([true, true, true])
    expect(up()).toBe(false)
  })

  it('cannot Skill without a skill point, or Ultimate below 110 energy', () => {
    const t = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    expect(t.instance.actions.skill!.canUse()).toBe(false)
    t.battle.party.setEnergy('hy', 109)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('hy', 110)
    expect(t.instance.actions.ultimate!.canUse()).toBe(true)
  })
})

describe('Hysilens: the talent\'s state', () => {
  it('a second application favours the absent states: 1/4 + 3/4 x (1 - 1/256) / 3', () => {
    const t = setup()
    t.use('basic')
    t.use('basic')
    for (const p of t.presence()) expect(p).toBeCloseTo(0.25 + 0.75 * (1 - 1 / 256) / 3, 12)
    expect(t.count()).toBeCloseTo(1.99609375, 10)
  })

  it('a state certainly there is not preferred: only the absent ones rise', () => {
    const t = setup()
    t.battle.applyDebuff({ id: stateId('windShear', 'hy'), target: 'enemy2', source: 'hy', duration: { turns: 1, tick: 'turnStart' } })
    t.allyAttack()
    const [wind, ...rest] = t.presence()
    expect(wind).toBe(1)
    for (const p of rest) expect(p).toBeCloseTo(1 / 3, 12)
    expect(t.held('enemy2', stateId('windShear', 'hy'))!.turnsLeft).toBe(1)
  })

  it('with all four there, only the one with the fewest turns left is refreshed', () => {
    const t = setup()
    for (const [type, turns] of [['windShear', 2], ['bleed', 2], ['burn', 1], ['shock', 2]] as const) {
      t.battle.applyDebuff({ id: stateId(type, 'hy'), target: 'enemy2', source: 'hy', duration: { turns, tick: 'turnStart' } })
    }
    t.battle.applyDebuff({ id: stateId('windShear', 'hy'), target: 'enemy2', source: 'hy', duration: { turns: 1, tick: 'turnStart' } })
    t.allyAttack()
    const left = STATE_TYPES.map((type) => t.held('enemy2', stateId(type, 'hy'))!.turnsLeft)
    expect(left).toEqual([2, 2, 1, 2])
  })

  it('an ally attack gives it once per action and enemy', () => {
    const t = setup()
    t.allyAttack(['enemy2', 'enemy2', 'enemy1'])
    expect([t.count('enemy1'), t.count('enemy2'), t.count('enemy3')]).toEqual([1, 1, 0])
  })

  it('not from a summon, a trigger, a DoT, an additional hit or outside an action', () => {
    const t = setup()
    t.allyAttack(['enemy2'], 'ally', 'trigger')
    t.battle.performAction('ally', 'x', 'basic', () => {
      t.battle.attack({ attacker: 'ally', ability: 'DOT', parts: [{ shape: 'single', target: 'enemy2', scaling: 1, hit: 0 }] })
      t.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'single', target: 'enemy2', scaling: 1, hit: 0, additional: true }] })
    })
    t.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'single', target: 'enemy2', scaling: 1, hit: 0 }] })
    expect(t.count()).toBe(0)
    // Lightning-Lord: logged as its owner's action, on its own turn.
    let count: number | undefined
    onSummonTurn(t.battle, 'ally', () => {
      const before = t.count('enemy1')
      t.allyAttack(['enemy1'])
      count = t.count('enemy1') - before
    })
    expect(count).toBe(0)
  })

  it('a bounce gives it at the chance it landed there', () => {
    const t = setup()
    t.battle.performAction('ally', 'x', 'basic', () => {
      t.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'bounce', scaling: 1, hits: 1, hit: 0 }] })
    })
    expect(t.count('enemy1')).toBeCloseTo(1 / 3, 10)
    expect(t.actions[0]!.debuffChance.enemy1).toBeCloseTo(1 / 3, 8)
  })

  it('E1: each application also gives a copy of the same state', () => {
    const t = setup({ eidolon: 1 })
    t.allyAttack()
    expect(t.presence('enemy2', true)).toEqual([0.25, 0.25, 0.25, 0.25])
    expect(t.instance.quantities!.dot_states!()).toBe(2)
  })

  it('none once she is downed', () => {
    const t = setup()
    t.battle.party.takeDamage('hy', 1e9, 'enemy1')
    t.allyAttack()
    expect(t.count()).toBe(0)
  })
})

describe('Hysilens: the states as DoT', () => {
  const certainState = (t: ReturnType<typeof setup>, type: (typeof STATE_TYPES)[number]) =>
    t.battle.applyDebuff({ id: stateId(type, 'hy'), target: 'enemy2', source: 'hy', duration: { turns: 2, tick: 'turnStart' } })

  it('each state is its own type and hit: 25% ATK, twice for one application, then gone', () => {
    const t = setup({ levels: noB1() })
    for (const type of STATE_TYPES) certainState(t, type)
    const hits: number[] = []
    t.battle.timeline.bus.on('attackResolved', (a) => hits.push(a.parts[0]!.hit))
    for (const type of STATE_TYPES) expect(t.battle.dots.chance('enemy2', type)).toBe(1)
    t.turn('enemy2')
    expect(hits).toEqual([1, 3, 0, 2])
    expect(t.dealt.map((d) => d.scaling)).toEqual([0.25, 0.25, 0.25, 0.25])
    t.turn('enemy2')
    t.turn('enemy2')
    expect(t.dealt).toHaveLength(8)
    expect(t.battle.dots.count('enemy2')).toBe(0)
  })

  it('Bleed is 20% of Max HP when that is less than the ATK cap; E5 raises the cap to 27.5%', () => {
    const low = setup({ levels: noB1(), enemyHp: 1500 })
    certainState(low, 'bleed')
    low.turn('enemy2')
    expect(low.dealt[0]!.scaling).toBeCloseTo((0.2 * 1500) / 3000, 12)
    const high = setup({ eidolon: 5, levels: noB1() })
    certainState(high, 'bleed')
    certainState(high, 'burn')
    high.turn('enemy2')
    expect(high.dealt.map((d) => d.scaling)).toEqual([0.275, 0.275])
  })
})

describe('Hysilens: Ultimate and Zone', () => {
  it('110 energy to 5, 200% AoE with 60 toughness, DEF down on the enemies during the hit', () => {
    const t = setup({ levels: noB1() })
    t.ult()
    expect(t.battle.party.get('hy').energy).toBe(5)
    expect(t.dealt.filter((d) => d.ability === 'ULT').map((d) => d.scaling)).toEqual([2, 2, 2])
    expect(t.battle.enemies.ids.map((id) => profile.toughness - t.battle.enemies.toughness(id))).toEqual([60, 60, 60])
    expect(t.requests[0]!.attacker.characterConditionals).toMatchObject({ ultZone: true })
    expect(t.battle.skillPoints).toBe(3)
  })

  it('then every DoT, the states it just gave included, deals 150% (trace B2)', () => {
    const t = setup()
    addDots(t, 'enemy2', 1)
    t.ult()
    const detonated = t.dots.filter((d) => d.reason === 'detonated' && d.enemy === 'enemy2')
    expect(detonated.map((d) => d.share)).toEqual([1.5, 1.5, 1.5, 1.5, 1.5])
    const table = loadLevelTable('1410', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    const locked = setup({ levels: new LevelView(table, levels, 0) })
    locked.ult()
    expect(locked.dots.filter((d) => d.reason === 'detonated')).toEqual([])
  })

  it('B1: deployed at the start of battle, and each deployment gives 1 Skill Point', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    expect([t.zone(), t.battle.skillPoints]).toEqual([true, 4])
    expect(t.held('enemy1', `${ZONE_DEF}:hy`)).toBeDefined()
    t.ult()
    expect(t.battle.skillPoints).toBe(5)
    const locked = setup({ levels: noB1() })
    locked.instance.onBattleStart!({ techniques: false })
    expect([locked.zone(), locked.battle.skillPoints]).toEqual([false, 3])
  })

  it('lasts 3 of her turn starts, then the DEF down goes too', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    t.turn('hy')
    t.turn('hy')
    expect(t.zone()).toBe(true)
    t.turn('hy')
    expect(t.zone()).toBe(false)
    expect(t.held('enemy1', `${ZONE_DEF}:hy`)).toBeUndefined()
  })

  it('goes when she is downed', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    t.battle.party.takeDamage('hy', 1e9, 'enemy1')
    expect(t.zone()).toBe(false)
    expect(t.held('enemy2', `${ZONE_DEF}:hy`)).toBeUndefined()
  })

  it('one 80% Physical DoT for each instance at the enemy turn start, its own not counted', () => {
    const t = setup()
    addDots(t, 'enemy2', 3)
    t.instance.onBattleStart!({ techniques: false })
    t.turn('enemy2')
    expect(t.zoneHits().map((d) => [d.enemy, d.reason])).toEqual([['enemy2', 'extra'], ['enemy2', 'extra'], ['enemy2', 'extra']])
    expect(t.dealt.filter((d) => d.ability === 'DOT').map((d) => d.scaling)).toEqual([0.8, 0.8, 0.8])
    t.turn('enemy2')
    expect(t.zoneHits()).toHaveLength(6)
  })

  it('at most 8 per window and enemy, 12 at E6 with 108%', () => {
    for (const [eidolon, cap, scaling] of [[0, 8, 0.8], [6, 12, 1.08]] as const) {
      const t = setup({ eidolon })
      addDots(t, 'enemy2', 13)
      t.instance.onBattleStart!({ techniques: false })
      t.turn('enemy2')
      expect(t.zoneHits()).toHaveLength(cap)
      expect(t.dealt.at(-1)!.scaling).toBeCloseTo(scaling, 12)
      t.turn('enemy2')
      expect(t.zoneHits()).toHaveLength(2 * cap)
    }
  })

  it('the Zone\'s own instances are not counted by a later attack of the same window', () => {
    const t = setup()
    addDots(t, 'enemy2', 2)
    t.instance.onBattleStart!({ techniques: false })
    const hit = () => t.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'single', target: 'enemy3', scaling: 1, hit: 0 }] })
    t.battle.performAction('ally', 'x', 'basic', () => {
      hit()
      t.battle.dots.detonate('enemy2', 1, 'ally')
      // A follow-up inside the action: the Zone deals when it ends, then again when the outer action ends.
      t.battle.performAction('ally', 'y', 'followUp', hit)
    })
    expect(t.zoneHits().filter((d) => d.enemy === 'enemy2')).toHaveLength(2)
  })

  it('a state is dealt at 2 turn starts and is gone before the second turn ends', () => {
    const t = setup()
    t.allyAttack()
    t.turn('enemy2')
    expect(t.count()).toBeCloseTo(1, 12)
    const info: TurnInfo = { unit: 'enemy2', serial: 1, index: 1, at: 0, cycle: 1 }
    t.battle.timeline.bus.emit('turnStart', info)
    t.battle.timeline.modifiers.tick(info, 'turnStart')
    expect(t.count()).toBe(0)
    expect(t.dots.reduce((sum, d) => sum + d.chance, 0)).toBeCloseTo(2, 12)
  })

  it('the Zone is gone at the start of her third turn, not at its end', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    t.turn('hy')
    t.turn('hy')
    expect(t.zone()).toBe(true)
    const info: TurnInfo = { unit: 'hy', serial: 1, index: 1, at: 0, cycle: 1 }
    t.battle.timeline.bus.emit('turnStart', info)
    t.battle.timeline.modifiers.tick(info, 'turnStart')
    expect(t.zone()).toBe(false)
  })

  it('a partial instance deals its part', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    t.battle.dots.define('test.half', { types: ['burn'], deal: () => 1 })
    t.battle.applyDebuff({ id: 'test.half', target: 'enemy2', source: 'ally', chance: 0.5 })
    t.turn('enemy2')
    expect(t.zoneHits().map((d) => d.chance)).toEqual([0.5])
    expect(t.dealt.at(-1)!.scaling).toBeCloseTo(0.4, 12)
  })

  it('after an ally attack that set DoTs off, and not after one that did not', () => {
    const t = setup()
    addDots(t, 'enemy2', 2)
    t.instance.onBattleStart!({ techniques: false })
    t.allyAttack()
    expect(t.zoneHits()).toHaveLength(0)
    t.battle.performAction('ally', 'x', 'basic', () => {
      t.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'single', target: 'enemy2', scaling: 1, hit: 0 }] })
      t.battle.dots.detonate('enemy2', 1, 'ally')
      expect(t.zoneHits()).toHaveLength(0)
    })
    // The two plain DoTs; the talent's states here are not certain and count at their chance.
    const states = t.dots.filter((d) => d.reason === 'detonated' && d.source === 'hy').reduce((sum, d) => sum + d.chance, 0)
    expect(t.zoneHits().reduce((sum, d) => sum + d.chance, 0)).toBeCloseTo(2 + states, 10)
  })

  it('a count left from outside an attack does not carry into the next window', () => {
    const t = setup()
    addDots(t, 'enemy2', 2)
    t.instance.onBattleStart!({ techniques: false })
    t.battle.dots.detonate('enemy2', 1, 'ally')
    t.turn('enemy2')
    expect(t.zoneHits()).toHaveLength(2)
  })

  it('nothing without the Zone', () => {
    const t = setup({ levels: noB1() })
    addDots(t, 'enemy2', 2)
    t.turn('enemy2')
    expect(t.zoneHits()).toHaveLength(0)
  })
})

describe('Hysilens: eidolons, traces and the kernel\'s switches', () => {
  const teammate = (t: ReturnType<typeof setup>) => {
    t.requests.length = 0
    t.allyAttack()
    return t.requests.find((r) => r.attacker.characterId === 'ally')!.teammates!.find((m) => m.characterId === '1410')!.characterConditionals!
  }

  it('E2: her Effect Hit Rate reaches the allies only while the Zone is up, at most 120%', () => {
    const t = setup({ eidolon: 2, ehr: 1.5 })
    expect(teammate(t).e2TeammateEhr).toBe(0)
    t.instance.onBattleStart!({ techniques: false })
    expect(teammate(t).e2TeammateEhr).toBe(1.2)
    const low = setup({ eidolon: 2, ehr: 0.9 })
    low.instance.onBattleStart!({ techniques: false })
    expect(teammate(low).e2TeammateEhr).toBe(0.9)
    const e0 = setup({ ehr: 1.5 })
    e0.instance.onBattleStart!({ techniques: false })
    expect(teammate(e0).e2TeammateEhr).toBe(0)
  })

  it('E4: the RES PEN switch follows the Zone', () => {
    const t = setup({ eidolon: 4 })
    expect(teammate(t)).toMatchObject({ e4ResPen: false, ultZone: false })
    t.instance.onBattleStart!({ techniques: false })
    expect(teammate(t)).toMatchObject({ e4ResPen: true, ultZone: true })
  })

  it('her own switches: DoT tick 1, no detonation, B3 by the trace', () => {
    const t = setup()
    t.use('basic')
    expect(t.requests[0]!.attacker.characterConditionals).toMatchObject({ tickCoefficient: 1, dotDetonation: false, ehrToDmg: true, ultDotStacks: 8 })
    const table = loadLevelTable('1410', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, true, false]
    const locked = setup({ levels: new LevelView(table, levels, 0) })
    locked.use('basic')
    expect(locked.requests[0]!.attacker.characterConditionals).toMatchObject({ ehrToDmg: false })
  })

  it('levels below maximum: scaled multiples and the vulnerability and DEF down taken back', () => {
    const table = loadLevelTable('1410', 0)!
    const levels = maxLevels(table, 0)
    levels.abilities = { basic: 1, skill: 1, ult: 1, talent: 1 }
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.use('skill')
    t.ult()
    expect(t.dealt.find((d) => d.ability === 'SKILL')!.scaling).toBeCloseTo(0.7, 12)
    expect(t.dealt.find((d) => d.ability === 'ULT')!.scaling).toBeCloseTo(1.2, 12)
    const injected = t.requests.at(-1)!.injectedBuffs ?? []
    const value = (stat: string) => injected.filter((b) => b.stat === stat).reduce((sum, b) => sum + b.value, 0)
    expect(value('VULNERABILITY')).toBeCloseTo(-0.1, 12)
    expect(value('DEF_PEN')).toBeCloseTo(-0.1, 12)
    t.dealt.length = 0
    t.turn('enemy2')
    expect(t.dealt.some((d) => Math.abs(d.scaling / 0.32 - 1) < 1e-9)).toBe(true)
  })

  it('technique: 2 of the 4 states on every enemy, copied at E1', () => {
    for (const [eidolon, copies] of [[0, 0], [1, 2]] as const) {
      const t = setup({ eidolon })
      t.instance.onBattleStart!({ techniques: true })
      expect(t.presence('enemy3')).toEqual([0.5, 0.5, 0.5, 0.5])
      expect(t.presence('enemy3', true).reduce((a, b) => a + b, 0)).toBe(copies)
    }
  })
})

describe('Hysilens: Cyrene\'s Ode to Ocean', () => {
  const run = (cyreneEidolon: number) => {
    const members = [member('hy', Hysilens, '1410'), member('ally', Ally, 'ally'), member('cy', Ally, '1415', cyreneEidolon)]
    const t = setup({ members, policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })) })
    t.battle.setCyreneEffect('hy', true, 'cy')
    addDots(t, 'enemy2', 1)
    return t
  }
  const shares = (t: ReturnType<typeof setup>) => [...new Set(t.dots.filter((d) => d.reason === 'detonated').map((d) => d.share))]

  it('Basic sets DoTs off at 60%, Skill at 80%, and 66% / 88% from an E3 Cyrene', () => {
    for (const [eidolon, basic, skill] of [[0, 0.6, 0.8], [3, 0.66, 0.88]] as const) {
      const t = run(eidolon)
      t.use('basic')
      expect(shares(t)).toEqual([basic])
      t.dots.length = 0
      t.use('skill')
      expect(shares(t)).toEqual([skill])
    }
  })

  it('60 energy after her next attack, once, and the DMG switch on', () => {
    const t = run(0)
    t.use('basic')
    expect(t.battle.party.get('hy').energy).toBe(80)
    t.use('basic')
    expect(t.battle.party.get('hy').energy).toBe(100)
    expect(t.requests.filter((r) => r.attacker.characterId === '1410').at(-1)!.attacker.characterConditionals).toMatchObject({ cyreneSpecialEffect: true })
  })
})

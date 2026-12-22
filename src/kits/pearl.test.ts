import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Element } from '../scenario/types'
import type { Kit } from './kit'
import { Pearl, PEARL_DEEP_LEARNING, PEARL_PROC, pearlScalings } from './pearl'

const profile = loadEnemyProfile('generic-moc')
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const RATE = { basic: 1000, enhancedElation: 700, ult: 400, extra: 2000 }
const HEAL = { skill: 500, basic: 300 }
const STATS = { ATK: 0, DEF: 4000, HP: 1e4, SPD: 100, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0.1 }

function recording() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const cb = request.attacker.characterConditionals?.certifiedBanger === true
      return fakeResult({
        BASIC: [{ damage: RATE.basic, scaling: 1 }, ...(cb ? [{ damage: RATE.enhancedElation, scaling: 1 }] : [])],
        ULT: [{ damage: RATE.ult, scaling: 1 }],
        SKILL_HEAL: [{ damage: HEAL.skill, output: 'HEAL' as const }],
        BASIC_HEAL: [{ damage: HEAL.basic, output: 'HEAL' as const }],
        ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: RATE.extra * h.multiple, scaling: h.multiple })) }),
      }, STATS)
    },
  }
  return { kernel, requests }
}

/** A made-up ally with a Basic ATK and an Ultimate that attack, and a `trigger` that attacks. */
const ally = (path: 'Elation' | 'Harmony', element: Element = 'Ice'): Kit => ({
  characterId: 'ally',
  path,
  element,
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (kind: 'basic' | 'ultimate' | 'trigger', ability: string) => () =>
      battle.performAction(self.key, kind, kind, () => {
        battle.attack({ attacker: self.key, ability, parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
      })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic', 'BASIC') },
        ultimate: { kind: 'ultimate', canUse: () => true, use: act('ultimate', 'ULT') },
        trigger: { kind: 'basic', canUse: () => true, use: act('trigger', 'BASIC') },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

interface Options {
  eidolon?: number
  /** Elation allies besides Pearl (keys e1, e2, e3); there is always a Harmony ally `h`. */
  elation?: number
  archElement?: Element
  weaknesses?: 'all' | Element[]
  enemyCount?: number
  techniques?: boolean
  levels?: LevelView
  skillPoints?: number
}

const member = (key: string, kit: Kit, eidolon: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: kit.characterId === 'ally' ? key : kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

function setup(options: Options = {}) {
  const { kernel, requests } = recording()
  const count = options.elation ?? 1
  const allies = ['e1', 'e2', 'e3'].slice(0, count).map((key) => member(key, ally('Elation', options.archElement), 0))
  const battle = new Battle({
    members: [member('pearl', Pearl, options.eidolon ?? 0, options.levels), ...allies, ...(count < 3 ? [member('h', ally('Harmony'), 0)] : [])],
    policy: [],
    profile,
    enemyCount: options.enemyCount ?? 1,
    weaknesses: options.weaknesses ?? 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: options.skillPoints ?? 3, techniques: options.techniques ?? false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.elation.start()
  const pearl = battle.member('pearl')
  if (options.techniques) pearl.instance.onBattleStart!({ techniques: true })
  const use = (action: 'basic' | 'skill' | 'ultimate', target?: string) => pearl.instance.actions[action]!.use(target)
  const act = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  const ult = (target = 'e1') => {
    battle.party.setEnergy('pearl', 180)
    use('ultimate', target)
  }
  const banger = (unit = 'pearl') => battle.elation.certifiedBanger(unit)
  const clearBanger = (unit = 'pearl') => {
    for (const m of battle.timeline.modifiers.on(unit)) if (battle.elation.isCertifiedBanger(m)) battle.timeline.modifiers.remove(unit, m.id)
  }
  let serial = 100
  const info = (unit: string, extra = false): TurnInfo => ({ unit, serial: ++serial, index: serial, at: 0, cycle: 1, ...(extra && { extra: true as const }) })
  const turnStart = (unit: string, extra = false) => battle.timeline.bus.emit('turnStart', info(unit, extra))
  const turnEnd = (unit: string, extra = false) => battle.timeline.bus.emit('turnEnd', info(unit, extra))
  const hits = (attacker: string, ability?: string) => dealt.filter((d) => d.attacker === attacker && (ability === undefined || d.ability === ability))
  const energy = (unit = 'pearl') => battle.party.get(unit).energy
  return { battle, requests, dealt, pearl, use, act, ult, banger, clearBanger, turnStart, turnEnd, hits, energy }
}

const levelsBelow = () => {
  const table = loadLevelTable('1503', 0)!
  const levels = maxLevels(table, 0)
  return new LevelView(table, { ...levels, abilities: { basic: 1, skill: 1, ult: 1, talent: 1, elation: 1 } }, 0)
}

describe('the kit', () => {
  it('is an Ice Elation character with 180 energy and Participant ID 104', () => {
    expect([Pearl.characterId, Pearl.path, Pearl.element, Pearl.maxEnergy]).toEqual(['1503', 'Elation', 'Ice', 180])
    expect(setup().pearl.instance.elationSkill!.order).toBe(104)
  })

  it('has the multiples of the text by eidolon', () => {
    expect(pearlScalings(0)).toMatchObject({ basic: 0.9, enhanced: 1, enhancedElation: 0.15, portrait: 0.6, lowHpReduction: 0.3 })
    expect(pearlScalings(0).elationSkill).toEqual([0.1, 0.15, 0.2, 0.4])
    expect(pearlScalings(3)).toMatchObject({ basic: 0.99, enhanced: 1.1, enhancedElation: 0.1625, portrait: 0.66, lowHpReduction: 0.3 })
    expect(pearlScalings(3).elationSkill).toEqual([0.105, 0.1575, 0.21, 0.42])
    expect(pearlScalings(5)).toMatchObject({ lowHpReduction: 0.33, skillHeal: { share: 0.132, flat: 264 } })
    expect(pearlScalings(5).elationSkill).toEqual([0.11, 0.165, 0.22, 0.44])
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic: +20 energy, +1 SP, 90% on one enemy (99% at E3)', () => {
    const t = setup({ enemyCount: 3 })
    t.use('basic')
    expect([t.energy(), t.battle.skillPoints]).toEqual([20, 4])
    expect(t.hits('pearl').map((d) => d.damage)).toEqual([0.9 * RATE.basic])
    const e3 = setup({ eidolon: 3 })
    e3.use('basic')
    expect(e3.hits('pearl')[0]!.damage).toBeCloseTo(0.99 * RATE.basic, 6)
  })

  it('a lower Basic level scales the multiple', () => {
    const t = setup({ levels: levelsBelow() })
    t.use('basic')
    expect(t.hits('pearl')[0]!.damage).toBeCloseTo(loadLevelTable('1503', 0)!.abilities.basic!.skills['150301']!.levels[0]![0]! * RATE.basic, 6)
  })

  it('Skill: -1 SP, +30 energy, +15 CB, heals all and the lowest share once more', () => {
    const t = setup()
    for (const unit of ['pearl', 'e1', 'h']) t.battle.party.consumeHp(unit, 8000)
    t.battle.party.consumeHp('h', 1000)
    t.use('skill')
    expect([t.battle.skillPoints, t.energy(), t.banger()]).toEqual([2, 30, 35])
    expect(['pearl', 'e1', 'h'].map((u) => t.battle.party.get(u).hp)).toEqual([2500, 2500, 2000])
    expect(t.dealt).toEqual([])
  })

  it('a lower Skill level heals less, in the ratio of its formula on her DEF', () => {
    const t = setup({ levels: levelsBelow() })
    t.battle.party.consumeHp('e1', 8000)
    t.battle.party.consumeHp('pearl', 1000)
    t.use('skill')
    const table = loadLevelTable('1503', 0)!
    const [, share, flat] = table.abilities.skill!.skills['150302']!.levels[0]!
    const amount = HEAL.skill * ((share! * STATS.DEF + flat!) / (0.12 * STATS.DEF + 240))
    expect(t.battle.party.get('e1').hp).toBeCloseTo(2000 + 2 * amount, 6)
  })
})

describe('Certified Banger', () => {
  it('is capped at 50, 75 with the path ascended, and never runs out', () => {
    const t = setup()
    for (let i = 0; i < 4; i++) t.use('skill'), t.battle.gainSkillPoints(1, 'pearl')
    expect(t.banger()).toBe(50)
    t.battle.elation.setAscension('test', { level: 1, refund: 0 })
    t.use('skill')
    expect(t.banger()).toBe(65)
    for (let i = 0; i < 10; i++) {
      const turn = { unit: 'pearl', serial: i + 1, index: i + 1, at: 0, cycle: 1 }
      t.battle.timeline.modifiers.tick(turn, 'turnStart')
      t.battle.timeline.modifiers.tick(turn, 'turnEnd')
    }
    expect(t.banger()).toBe(65)
  })

  it('B2: +5 when an ally turn starts, 50 between two of her turns, counted even over the cap', () => {
    const t = setup()
    t.clearBanger()
    t.turnStart('e1')
    t.turnStart('h')
    expect(t.banger()).toBe(10)
    for (let i = 0; i < 12; i++) t.turnStart('h')
    expect(t.banger()).toBe(50)
    t.clearBanger()
    t.turnStart('h')
    expect(t.banger()).toBe(0)
    // Her own turn resets the count first, so it gives 5 too.
    t.turnStart('pearl')
    expect(t.banger()).toBe(5)
  })

  it('B2: not on an extra turn, not on an enemy, not with the trace locked', () => {
    const t = setup()
    t.turnStart('e1', true)
    t.turnStart(t.battle.primary)
    expect(t.banger()).toBe(20)
    const table = loadLevelTable('1503', 0)!
    const locked = new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, false, true] }, 0)
    const u = setup({ levels: locked })
    u.turnStart('e1')
    expect(u.banger()).toBe(20)
    expect(u.pearl.instance.attackerState(u.battle.primary).characterConditionals).toMatchObject({ traceEffectRes: false })
  })

  it('the Technique gives 20', () => {
    expect(setup({ techniques: true }).banger()).toBe(40)
  })
})

describe('Ultimate', () => {
  it('needs another character standing as its target', () => {
    const t = setup()
    t.battle.party.setEnergy('pearl', 180)
    expect(() => t.use('ultimate')).toThrow(/needs a target/)
    expect(() => t.use('ultimate', 'pearl')).toThrow(/another character/)
    expect(() => t.use('ultimate', 'nobody')).toThrow(/another character/)
  })

  it('is available at 180 energy with someone to give it to', () => {
    const t = setup()
    const ready = () => t.pearl.instance.actions.ultimate!.canUse()
    t.battle.party.setEnergy('pearl', 179)
    expect(ready()).toBe(false)
    t.battle.party.setEnergy('pearl', 180)
    expect(ready()).toBe(true)
    for (const unit of ['e1', 'h']) t.battle.party.takeDamage(unit, 1e9, 'enemy')
    expect(t.battle.party.get('e1').downed).toBe(true)
    expect(ready()).toBe(false)
  })

  it('spends the energy, gains 5 and 20 CB, gives 3 Charges', () => {
    const t = setup()
    t.ult()
    expect([t.energy(), t.banger()]).toEqual([5, 40])
    expect(t.pearl.instance.quantities!.charges!()).toBe(3)
    expect(t.battle.timeline.modifiers.has('e1', PEARL_DEEP_LEARNING)).toBe(true)
    t.ult('h')
    expect(t.battle.timeline.modifiers.has('e1', PEARL_DEEP_LEARNING)).toBe(false)
    expect(t.battle.timeline.modifiers.has('h', PEARL_DEEP_LEARNING)).toBe(true)
  })

  it('advances the AA 10 / 15 / 30% by Elation characters, 30% plus an extra turn at 4', () => {
    for (const [elation, advance, extra] of [[0, 0.1, 0], [1, 0.15, 0], [2, 0.3, 0], [3, 0.3, 1]] as const) {
      const t = setup({ elation })
      const target = elation === 0 ? 'h' : 'e1'
      const before = t.battle.timeline.gauge(target)
      t.ult(target)
      expect(before - t.battle.timeline.gauge(target)).toBeCloseTo(advance * 10_000, 6)
      expect(t.battle.timeline.pendingExtraTurns()).toEqual(extra ? [target] : [])
    }
  })

  it('E2 advances the other Elation allies too, not the Harmony one', () => {
    const t = setup({ eidolon: 2, elation: 2 })
    const before = ['e2', 'h', 'pearl'].map((u) => t.battle.timeline.gauge(u))
    t.ult('e1')
    const moved = ['e2', 'h', 'pearl'].map((u, i) => before[i]! - t.battle.timeline.gauge(u))
    expect(moved[0]).toBeCloseTo(3000, 6)
    expect(moved.slice(1)).toEqual([0, 0])
    const e0 = setup({ elation: 2 })
    const was = e0.battle.timeline.gauge('e2')
    e0.ult('e1')
    expect(e0.battle.timeline.gauge('e2')).toBe(was)
  })

  it('the extra turn lends 30 CB and 60 Punchline and takes both back at its end; E2 doubles them', () => {
    for (const [eidolon, factor] of [[0, 1], [2, 2]] as const) {
      const t = setup({ eidolon, elation: 3 })
      t.ult('e1')
      const banger = t.banger('e1')
      const punchline = t.battle.elation.punchline
      t.turnStart('e1')
      t.turnEnd('e1')
      expect([t.banger('e1'), t.battle.elation.punchline]).toEqual([banger, punchline])
      t.clearBanger()
      t.turnStart('e1', true)
      expect([t.banger('e1'), t.battle.elation.punchline]).toEqual([banger + 30 * factor, punchline + 60 * factor])
      // B2 does not count an extra turn as the ally's turn beginning.
      expect(t.banger()).toBe(0)
      t.turnEnd('e1', true)
      expect([t.banger('e1'), t.battle.elation.punchline]).toEqual([banger, punchline])
    }
  })

  it('B3: the Elation AA next Ultimate gives her a fixed 90 energy, once', () => {
    const t = setup()
    t.ult('e1')
    t.act('e1', 'basic')
    expect(t.energy()).toBe(5)
    t.act('e1', 'ultimate')
    expect(t.energy()).toBe(95)
    t.act('e1', 'ultimate')
    expect(t.energy()).toBe(95)
  })

  it('B3: nothing from a non-Elation AA or with the trace locked', () => {
    const t = setup()
    t.ult('h')
    t.act('h', 'ultimate')
    expect(t.energy()).toBe(5)
    const table = loadLevelTable('1503', 0)!
    const u = setup({ levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, true, false] }, 0) })
    u.ult('e1')
    u.act('e1', 'ultimate')
    expect(u.energy()).toBe(5)
  })
})

describe('Deep Learning', () => {
  it('enhanced Basic: +30 energy, +1 SP, AoE 100% and 15%, then 60% on the AA stats, heals', () => {
    const t = setup({ enemyCount: 3 })
    t.ult('e1')
    for (const unit of ['pearl', 'e1', 'h']) t.battle.party.consumeHp(unit, 8000)
    const sp = t.battle.skillPoints
    const actions: EngineEvents['actionUsed'][] = []
    t.battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
    t.use('basic')
    expect([t.energy(), t.battle.skillPoints - sp]).toEqual([35, 1])
    expect(t.hits('pearl').map((d) => d.scaling)).toEqual([1.15, 1.15, 1.15])
    expect(t.hits('pearl')[0]!.damage).toBeCloseTo(RATE.basic + 0.15 * RATE.enhancedElation, 6)
    expect(t.hits('e1', 'EXTRA').map((d) => d.scaling)).toEqual([0.6, 0.6, 0.6])
    expect(t.hits('e1', 'EXTRA')[0]!.damage).toBeCloseTo(0.6 * RATE.extra, 6)
    expect(actions.map((a) => [a.actor, a.action, a.kind])).toEqual([['pearl', 'enhanced_basic', 'basic']])
    // Two heals on the first of the tie, one on the others.
    expect(['pearl', 'e1', 'h'].map((u) => t.battle.party.get(u).hp)).toEqual([2600, 2300, 2300])
  })

  it('the 15% and the 60% hits count her CB and the AA CB', () => {
    const t = setup()
    t.ult('e1')
    const own = t.banger()
    t.battle.elation.gainCertifiedBanger('e1', 7)
    t.use('basic')
    const request = t.requests.find((r) => r.attacker.characterId === 'e1' && r.extraHits !== undefined)!
    expect(request.extraHits).toEqual([{ id: 'pearl.portrait', damageType: 'ELATION', multiple: 1, punchline: 27 }])
    const mine = t.requests.filter((r) => r.attacker.characterId === '1503').at(-1)!
    expect(mine.attacker.characterConditionals).toMatchObject({ deepLearning: true, certifiedBanger: true, certifiedBangerStacks: own })
  })

  it('a non-Elation AA: no 15%, no 60%', () => {
    const t = setup()
    t.ult('h')
    t.use('basic')
    expect(t.hits('pearl').map((d) => d.scaling)).toEqual([1])
    expect(t.hits('h')).toEqual([])
  })

  it('no 15% without CB of hers', () => {
    const t = setup()
    t.ult('e1')
    t.clearBanger()
    t.use('basic')
    expect(t.hits('pearl').map((d) => d.scaling)).toEqual([1])
  })

  it('E6: 240% more on the AA stats', () => {
    const t = setup({ eidolon: 6 })
    t.ult('e1')
    t.use('basic')
    expect(t.hits('e1', 'EXTRA').map((d) => d.scaling)).toEqual([0.66, 2.4])
    expect(t.hits('pearl').map((d) => d.scaling)).toEqual([expect.closeTo(1.2625, 6)])
  })

  it('lasts 3 enhanced Basics, the third still under it, then the Basic is normal', () => {
    const t = setup()
    t.ult('e1')
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => {
      if (d.attacker === 'pearl') seen.push(t.pearl.instance.attackerState(t.battle.primary).characterConditionals!.deepLearning)
    })
    for (let i = 0; i < 3; i++) t.use('basic')
    expect(seen).toEqual([true, true, true])
    expect(t.pearl.instance.quantities!.deep_learning!()).toBe(false)
    expect(t.battle.timeline.modifiers.has('e1', PEARL_DEEP_LEARNING)).toBe(false)
    const before = t.hits('pearl').length
    t.use('basic')
    expect(t.hits('pearl').slice(before).map((d) => d.scaling)).toEqual([0.9])
  })

  it('a new Ultimate refills the Charges', () => {
    const t = setup()
    t.ult('e1')
    t.use('basic')
    t.ult('e1')
    expect(t.pearl.instance.quantities!.charges!()).toBe(3)
  })

  it('stops with an error when the enemies are weak to Ice but not to the AA element', () => {
    for (const weaknesses of [['Ice'], ['Fire']] as Element[][]) {
      const t = setup({ archElement: 'Fire', weaknesses })
      t.ult('e1')
      expect(() => t.use('basic')).toThrow(/weak to only one of the two/)
    }
    const both = setup({ archElement: 'Fire', weaknesses: ['Ice', 'Fire'] })
    both.ult('e1')
    both.use('basic')
    expect(both.hits('e1', 'EXTRA')).toHaveLength(1)
  })

  it('a downed AA keeps the Charges but its hits stop', () => {
    const t = setup()
    t.ult('e1')
    t.battle.party.takeDamage('e1', 1e9, 'enemy')
    t.use('basic')
    expect(t.hits('e1')).toEqual([])
    expect(t.hits('pearl').map((d) => d.scaling)).toEqual([1])
  })
})

describe('Elation Skill', () => {
  const skill = (t: ReturnType<typeof setup>) => t.pearl.instance.elationSkill!.use({ punchline: 9, instant: true, dealt: () => 0 })

  it('+5 energy, and every ally next attack adds Elation DMG on each enemy hit, once', () => {
    const t = setup({ enemyCount: 3 })
    skill(t)
    expect(t.energy()).toBe(5)
    expect(['pearl', 'e1', 'h'].map((u) => t.battle.timeline.modifiers.get(u, PEARL_PROC)?.stacks)).toEqual([0.15, 0.15, 0.15])
    t.act('h', 'basic')
    expect(t.hits('h', 'EXTRA').map((d) => d.scaling)).toEqual([0.15, 0.15, 0.15])
    t.act('h', 'basic')
    expect(t.hits('h', 'EXTRA')).toHaveLength(3)
    t.use('basic')
    expect(t.hits('pearl', 'EXTRA').map((d) => d.scaling)).toEqual([0.15])
  })

  it('counts the attacker Certified Banger', () => {
    const t = setup()
    skill(t)
    t.battle.elation.gainCertifiedBanger('e1', 4)
    t.act('e1', 'basic')
    const request = t.requests.filter((r) => r.attacker.characterId === 'e1').at(-1)!
    expect(request.extraHits).toEqual([{ id: 'pearl.dissolve', damageType: 'ELATION', multiple: 1, punchline: 24 }])
  })

  it('is not used up by a trigger', () => {
    const t = setup()
    skill(t)
    t.act('e1', 'trigger')
    expect(t.hits('e1', 'EXTRA')).toEqual([])
    t.act('e1', 'basic')
    expect(t.hits('e1', 'EXTRA')).toHaveLength(1)
  })

  it('a memosprite attack uses up its own mark, on its owner stats', () => {
    const t = setup()
    t.battle.addMemosprite({ id: 'memo', owner: 'e1', name: 'memo', baseSpd: 100, maxHp: 1000, baseAggro: 100, takeTurn: () => {} })
    skill(t)
    t.battle.performAction('memo', 'hit', 'basic', () => {
      t.battle.attack({ attacker: 'e1', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
    })
    expect(t.hits('e1', 'EXTRA')).toHaveLength(1)
    expect([t.battle.timeline.modifiers.has('memo', PEARL_PROC), t.battle.timeline.modifiers.has('e1', PEARL_PROC)]).toEqual([false, true])
  })

  it('tiers by Elation characters; E3, E5 and E4 raise it; a new one replaces the old', () => {
    const stacks = (elation: number, eidolon = 0) => {
      const t = setup({ elation, eidolon })
      skill(t)
      skill(t)
      return t.battle.timeline.modifiers.get('pearl', PEARL_PROC)!.stacks
    }
    expect([0, 1, 2, 3].map((n) => stacks(n))).toEqual([0.1, 0.15, 0.2, 0.4])
    expect(stacks(1, 3)).toBeCloseTo(0.1575, 9)
    expect(stacks(1, 4)).toBeCloseTo(0.315, 9)
    expect(stacks(1, 5)).toBeCloseTo(0.33, 9)
  })
})

describe('Talent and Eidolons', () => {
  it('allies at half HP or lower take 30% less (33% at E5)', () => {
    for (const [eidolon, kept] of [[0, 0.7], [5, 0.67]] as const) {
      const t = setup({ eidolon })
      t.battle.party.consumeHp('h', 4999)
      expect(t.battle.party.damageTakenMultiplier('h')).toBe(1)
      t.battle.party.consumeHp('h', 1)
      expect(t.battle.party.damageTakenMultiplier('h')).toBeCloseTo(kept, 9)
      t.battle.party.heal('h', 10, 'pearl')
      expect(t.battle.party.damageTakenMultiplier('h')).toBe(1)
    }
  })

  it('E1: twice a battle a knocked down ally stays at half Max HP', () => {
    const t = setup({ eidolon: 1 })
    const kill = (unit: string) => t.battle.party.takeDamage(unit, 1e9, 'enemy')
    for (const unit of ['h', 'pearl']) {
      kill(unit)
      expect([t.battle.party.get(unit).downed, t.battle.party.get(unit).hp]).toEqual([false, 5000])
    }
    kill('e1')
    expect(t.battle.party.get('e1').downed).toBe(true)
    const e0 = setup()
    e0.battle.party.takeDamage('h', 1e9, 'enemy')
    expect(e0.battle.party.get('h').downed).toBe(true)
  })

  it('her being knocked down ends Deep Learning, the marks and the damage reduction', () => {
    const t = setup()
    t.ult('e1')
    t.pearl.instance.elationSkill!.use({ punchline: 1, instant: true, dealt: () => 0 })
    t.battle.party.consumeHp('h', 6000)
    t.battle.party.takeDamage('pearl', 1e9, 'enemy')
    expect(t.battle.timeline.modifiers.has('e1', PEARL_DEEP_LEARNING)).toBe(false)
    expect(t.battle.timeline.modifiers.has('e1', PEARL_PROC)).toBe(false)
    expect(t.battle.party.damageTakenMultiplier('h')).toBe(1)
    expect(t.pearl.instance.quantities!.deep_learning!()).toBe(false)
  })

  it('tells the kernel which eidolon switches are on', () => {
    const at = (eidolon: number) => setup({ eidolon }).pearl.instance.attackerState('enemy').characterConditionals
    expect(at(0)).toMatchObject({ e1ElationShare: false, e2Merrymake: false, e4ElationSkillBoost: false, e6Buffs: false, talentLowHpDmgReduction: false })
    expect(at(6)).toMatchObject({ e1ElationShare: true, e2Merrymake: true, e4ElationSkillBoost: true, e6Buffs: true, lowestHpTargetHeal: false })
    const t = setup()
    expect(t.pearl.instance.teammateState(t.battle.member('h'), t.battle.primary).characterConditionals).toMatchObject({ elationSkillProc: false, deepLearning: false })
  })
})

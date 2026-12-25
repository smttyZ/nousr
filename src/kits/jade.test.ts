import { describe, expect, it } from 'vitest'
import { Battle, type HitPart, type MemberSetup } from '../battle/battle'
import { battleOf, noBuild, noCone } from '../equipment/setTestKit'
import type { EngineEvents } from '../engine'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels, type MemberLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { COLLECTOR_MODIFIER, E4_MODIFIER, Jade } from './jade'
import type { Kit } from './kit'

/** Per 100% of the multiple every hit is 1,000. */
const kernel: DamageKernel = {
  actionDamage(request: DamageRequest) {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, ULT: hit, FUA: hit, BREAK: hit, ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 1000 * h.multiple, scaling: h.multiple })) }) })
  },
}

/** An ally whose actions hit: `single` one enemy, `aoe` all, `bounce` 2 random hits; `follow` a single-target follow-up. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (name: string, kind: EngineEvents['actionUsed']['kind'], part: HitPart | undefined) => () =>
      battle.performAction(self.key, name, kind, () => {
        if (part) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [part] })
      })
    const single: HitPart = { shape: 'single', scaling: 1, hit: 0 }
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic', 'basic', single) },
        single: { kind: 'skill', canUse: () => true, use: act('single', 'skill', single) },
        aoe: { kind: 'skill', canUse: () => true, use: act('aoe', 'skill', { shape: 'aoe', scaling: 1, hit: 0 }) },
        bounce: { kind: 'skill', canUse: () => true, use: act('bounce', 'skill', { shape: 'bounce', scaling: 1, hit: 0, hits: 2 }) },
        support: { kind: 'skill', canUse: () => true, use: act('support', 'skill', undefined) },
        follow: { kind: 'basic', canUse: () => true, use: act('follow', 'followUp', single) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0, baseSpd = 100): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  equipment: { lightCone: noCone, sets: [] },
})

interface Options {
  eidolon?: number
  enemies?: number
  techniques?: boolean
  levels?: Partial<Pick<MemberLevels, 'abilities' | 'majorTraces'>>
  policy?: Rule[]
}

const table = loadLevelTable('1314', 0)!

function setup(options: Options = {}) {
  const e = options.eidolon ?? 0
  const levels = maxLevels(table, e)
  const jadeMember: MemberSetup = {
    ...member('jade', Jade, '1314', e, 103),
    ...(options.levels && {
      levels: new LevelView(table, { ...levels, ...options.levels, abilities: { ...levels.abilities, ...options.levels.abilities } }, e),
    }),
  }
  const members = [jadeMember, member('a', Ally, 'ally', 0, 90), member('b', Ally, 'ally', 0, 80)]
  const policy = options.policy ?? members.map((m): Rule => ({ unit: m.key, use: 'basic', when: [] }))
  const battle: Battle = battleOf(members, policy, kernel, {
    start: { energy: 0, skillPoints: 5, techniques: options.techniques ?? false },
    enemyCount: options.enemies ?? 3,
    cycles: 1,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const jade = battle.member('jade').instance
  jade.onBattleStart?.({ techniques: options.techniques ?? false })
  const q = (name: string) => jade.quantities![name]!() as number
  const act = (who: string, what: string, target?: string) => battle.member(who).instance.actions[what]!.use(target)
  const skill = (target: string) => {
    battle.gainSkillPoints(1)
    act('jade', 'skill', target)
  }
  const ult = () => {
    battle.party.setEnergy('jade', 140)
    act('jade', 'ultimate')
  }
  const conditionals = () => jade.attackerState(battle.primary).characterConditionals!
  const fuas = () => actions.filter((a) => a.action === 'talent_follow_up').length
  const energy = () => battle.party.get('jade').energy
  let serial = 0
  const turn = (unit: string, extra = false) => {
    serial += 1
    const info = { unit, serial, index: serial, at: 0, cycle: 1, ...(extra && { extra: true as const }) }
    battle.timeline.bus.emit('turnStart', info)
  }
  /** Damage one call produced, as [attacker, ability, enemy, scaling]. */
  const during = (run: () => void) => {
    const from = dealt.length
    run()
    return dealt.slice(from)
  }
  return { battle, dealt, actions, q, act, skill, ult, conditionals, fuas, energy, turn, during, jade }
}

const sum = (list: EngineEvents['damageDealt'][], attacker: string, ability: string) =>
  list.filter((d) => d.attacker === attacker && d.ability === ability).reduce((n, d) => n + d.scaling, 0)

describe('battle start', () => {
  it('gives 1 Pawned Asset per enemy (B1) and advances her 50% (B2)', () => {
    const t = setup({ enemies: 5 })
    expect(t.q('pawned_asset')).toBe(5)
    expect(t.battle.timeline.gauge('jade')).toBeCloseTo(5000)
  })

  it('without B1 and B2 gives neither', () => {
    const t = setup({ levels: { majorTraces: [false, false, true] } })
    expect(t.q('pawned_asset')).toBe(0)
    expect(t.battle.timeline.gauge('jade')).toBeCloseTo(10_000)
  })

  it('the Technique gives 15 Pawned Asset and 1 Charge per enemy, and no damage', () => {
    const t = setup({ techniques: true, enemies: 5 })
    expect(t.q('pawned_asset')).toBe(20)
    expect(t.q('charge')).toBe(5)
    expect(t.dealt).toHaveLength(0)
  })
})

describe('Basic ATK', () => {
  it('is a blast of 90% / 30% (99% / 33% at E5), +1 SP, 20 energy, 1 Charge per enemy hit', () => {
    for (const [eidolon, main, side] of [[0, 0.9, 0.3], [5, 0.99, 0.33]] as const) {
      const t = setup({ eidolon })
      t.battle.spendSkillPoints(2)
      const hits = t.during(() => t.act('jade', 'basic'))
      expect(t.battle.skillPoints).toBe(4)
      expect(t.energy()).toBe(20)
      expect(t.q('charge')).toBe(3)
      expect(hits.map((h) => h.scaling).sort()).toEqual([side, side, main].sort())
    }
  })
})

describe('Skill and the Debt Collector', () => {
  it('costs 1 SP, gives 30 energy and SPD +30 to the ally, and locks the Skill', () => {
    const t = setup()
    t.act('jade', 'skill', 'a')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy()).toBe(30)
    expect(t.battle.timeline.modifiers.get('a', COLLECTOR_MODIFIER)!.spdFlat).toBe(30)
    expect(t.jade.actions.skill!.canUse()).toBe(false)
    expect(t.jade.teammateState(t.battle.member('a'), t.battle.primary).characterConditionals).toEqual({ debtCollectorSpdBuff: true })
    expect(t.jade.teammateState(t.battle.member('b'), t.battle.primary).characterConditionals).toEqual({ debtCollectorSpdBuff: false })
    expect(() => t.act('jade', 'skill', 'b')).toThrow(/cannot use/)
  })

  it('lasts 3 of Jade\'s turn starts; extra turns and other turns do not count', () => {
    const t = setup()
    t.skill('a')
    t.turn('a')
    t.turn('jade', true)
    t.turn('jade')
    t.turn('jade')
    expect(t.q('debt_collector_turns')).toBe(1)
    expect(t.jade.actions.skill!.canUse()).toBe(false)
    t.turn('jade')
    expect(t.q('has_debt_collector')).toBe(false)
    expect(t.battle.timeline.modifiers.has('a', COLLECTOR_MODIFIER)).toBe(false)
    expect(t.jade.actions.skill!.canUse()).toBe(true)
  })

  it('needs an ally character', () => {
    const t = setup()
    expect(() => t.act('jade', 'skill')).toThrow(/needs a target/)
    expect(() => t.act('jade', 'skill', t.battle.primary)).toThrow(/not an ally character/)
  })

  it('after the ally Collector attacks: 2% Max HP, 25% Additional DMG by Jade on each enemy hit, 1 Charge each', () => {
    for (const [eidolon, multiple] of [[0, 0.25], [3, 0.27]] as const) {
      const t = setup({ eidolon })
      t.skill('a')
      const hits = t.during(() => t.act('a', 'aoe'))
      const additional = hits.filter((h) => h.attacker === 'jade')
      expect(additional.map((h) => h.ability)).toEqual(['EXTRA', 'EXTRA', 'EXTRA'])
      for (const h of additional) expect(h.scaling).toBeCloseTo(multiple)
      expect(t.battle.party.get('a').hp).toBeCloseTo(9800)
      expect(t.q('charge')).toBe(3)
    }
  })

  it('the HP cost stops at 1', () => {
    const t = setup()
    t.skill('a')
    t.battle.party.consumeHp('a', 9950)
    t.act('a', 'single')
    expect(t.battle.party.get('a').hp).toBeCloseTo(1)
    t.act('a', 'single')
    expect(t.battle.party.get('a').downed).toBe(false)
    expect(t.battle.party.get('a').hp).toBeCloseTo(1)
  })

  it('counts the Collector\'s follow-ups, and nothing from others, non-attacks or triggers', () => {
    const t = setup()
    t.skill('a')
    t.act('b', 'aoe')
    t.act('a', 'support')
    expect(t.q('charge')).toBe(0)
    expect(t.battle.party.get('a').hp).toBeCloseTo(10_000)
    t.act('a', 'follow')
    expect(t.q('charge')).toBe(1)
    t.battle.performAction('a', 'z', 'trigger', () => t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }))
    expect(t.q('charge')).toBe(1)
    expect(t.q('charge')).toBe(1)
  })

  it('does not count what the Collector\'s summon does on its own turn, though it is booked under the Collector', () => {
    const t = setup()
    t.skill('a')
    t.battle.addSummon({
      id: 'a.summon',
      owner: 'a',
      baseSpd: 100,
      takeTurn: () => t.battle.performAction('a', 'z', 'followUp', () => t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })),
    })
    const engine = t.battle as unknown as { takeTurn(turn: { unit: string, serial: number, index: number, at: number, cycle: number }): void }
    engine.takeTurn({ unit: 'a.summon', serial: 1, index: 1, at: 0, cycle: 1 })
    expect(t.actions.at(-1)!.summon).toBe('a.summon')
    expect(t.q('charge')).toBe(0)
    expect(t.battle.party.get('a').hp).toBeCloseTo(10_000)
  })

  it('random-target attacks give the expected number of enemies hit', () => {
    const t = setup()
    t.skill('a')
    const hits = t.during(() => t.act('a', 'bounce'))
    // 2 hits on 3 enemies: each is hit with 1 - (2/3)^2 = 5/9.
    expect(t.q('charge')).toBeCloseTo(3 * 5 / 9)
    expect(sum(hits, 'jade', 'EXTRA')).toBeCloseTo(0.25 * 3 * 5 / 9)
  })

  it('a self Collector: no SPD, no HP cost, Additional DMG on her own attacks', () => {
    const t = setup()
    t.skill('jade')
    expect(t.battle.timeline.modifiers.get('jade', COLLECTOR_MODIFIER)!.spdFlat ?? 0).toBe(0)
    const hits = t.during(() => t.act('jade', 'basic'))
    expect(sum(hits, 'jade', 'EXTRA')).toBeCloseTo(0.75)
    expect(t.battle.party.get('jade').hp).toBeCloseTo(10_000)
  })

  it('without E6 her own attacks give an ally Collector no extras', () => {
    const t = setup()
    t.skill('a')
    expect(sum(t.during(() => t.act('jade', 'basic')), 'jade', 'EXTRA')).toBe(0)
  })

  it('ends when the Collector is downed, and when Jade is', () => {
    for (const who of ['a', 'jade']) {
      const t = setup()
      t.skill('a')
      t.battle.timeline.bus.emit('unitDowned', { unit: who, at: 0 })
      expect(t.q('has_debt_collector')).toBe(false)
      expect(t.battle.timeline.modifiers.has('a', COLLECTOR_MODIFIER)).toBe(false)
    }
  })
})

describe('Talent Follow-Up', () => {
  it('fires at 8 Charge, keeps the excess, gives 5 Pawned Asset and 10 energy, 120% in 5 hits', () => {
    const t = setup({ enemies: 5 })
    t.act('jade', 'basic') // 3 enemies of 5: the middle one and its neighbours
    t.act('jade', 'basic')
    expect(t.fuas()).toBe(0)
    const before = t.energy()
    const hits = t.during(() => t.act('jade', 'basic'))
    expect(t.fuas()).toBe(1)
    expect(t.q('charge')).toBe(1)
    expect(t.q('pawned_asset')).toBe(10)
    expect(t.energy() - before).toBe(30)
    expect(sum(hits, 'jade', 'FUA')).toBeCloseTo(1.2 * 5)
  })

  it('is 132% at E3, and gives no Charge itself', () => {
    const t = setup({ eidolon: 3, enemies: 5 })
    t.skill('a')
    t.act('a', 'aoe')
    const hits = t.during(() => t.act('a', 'aoe'))
    expect(sum(hits, 'jade', 'FUA')).toBeCloseTo(1.32 * 5)
    expect(t.q('charge')).toBe(2)
  })

  it('fires back to back while there are 8 Charge', () => {
    const t = setup({ enemies: 5 })
    t.skill('a')
    t.battle.party.setDeparted('jade', true)
    for (let i = 0; i < 4; i++) t.act('a', 'aoe')
    t.battle.party.setDeparted('jade', false)
    t.act('a', 'aoe')
    expect(t.fuas()).toBe(3)
    expect(t.q('charge')).toBe(1)
  })

  it('gives its 5 stacks before its damage', () => {
    const t = setup({ enemies: 5 })
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => d.ability === 'FUA' && seen.push(t.conditionals().pawnedAssetStacks))
    t.act('jade', 'basic')
    t.act('jade', 'basic')
    t.act('jade', 'basic')
    expect(seen[0]).toBe(10)
  })

  it('caps Pawned Asset at 50', () => {
    const t = setup({ techniques: true, enemies: 5 })
    for (let i = 0; i < 30; i++) t.ult()
    expect(t.q('pawned_asset')).toBe(50)
  })

  it('does not fire for a departed Jade', () => {
    const t = setup({ enemies: 5 })
    t.skill('a')
    t.battle.party.setDeparted('jade', true)
    t.act('a', 'aoe')
    t.act('a', 'aoe')
    expect(t.fuas()).toBe(0)
    expect(t.q('charge')).toBe(10)
  })
})

describe('Ultimate', () => {
  it('240% AoE (264% at E5), 5 energy, 1 Charge per enemy', () => {
    for (const [eidolon, multiple] of [[0, 2.4], [5, 2.64]] as const) {
      const t = setup({ eidolon })
      const hits = t.during(() => t.ult())
      expect(sum(hits, 'jade', 'ULT')).toBeCloseTo(3 * multiple)
      expect(t.energy()).toBe(5)
      expect(t.q('charge')).toBe(3)
    }
  })

  it('enhances the next 2 Follow-Ups by 80% (88% at E5), and another Ultimate resets the count to 2', () => {
    for (const [eidolon, enhanced, plain] of [[0, 2.0, 1.2], [5, 2.2, 1.32]] as const) {
      const t2 = setup({ eidolon, enemies: 5 })
      t2.skill('a')
      t2.ult() // 5 Charge
      const first = t2.during(() => t2.act('a', 'aoe')) // 10 -> 2
      expect(sum(first, 'jade', 'FUA')).toBeCloseTo(enhanced * 5)
      expect(t2.q('enhanced_follow_ups')).toBe(1)
      t2.act('a', 'aoe')
      const second = t2.during(() => t2.act('a', 'aoe'))
      expect(sum(second, 'jade', 'FUA')).toBeCloseTo(enhanced * 5)
      expect(t2.q('enhanced_follow_ups')).toBe(0)
      const third = t2.during(() => t2.act('a', 'aoe'))
      expect(sum(third, 'jade', 'FUA')).toBeCloseTo(plain * 5)
    }
  })

  it('a second Ultimate does not stack the enhancement past 2', () => {
    const t = setup({ enemies: 1 })
    t.ult()
    t.ult()
    expect(t.q('enhanced_follow_ups')).toBe(2)
  })

  it('no DEF ignore below E4', () => {
    const t = setup({ eidolon: 3 })
    t.ult()
    expect(t.battle.timeline.modifiers.has('jade', E4_MODIFIER)).toBe(false)
  })

  it('E4: DEF ignore from the Ultimate itself, for 3 turns', () => {
    const t = setup({ eidolon: 4 })
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => d.ability === 'ULT' && seen.push(t.conditionals().e4DefShredBuff))
    t.ult()
    expect(seen).toEqual([true, true, true])
    for (let serial = 1; serial <= 3; serial++) {
      expect(t.battle.timeline.modifiers.has('jade', E4_MODIFIER)).toBe(true)
      for (const phase of ['turnStart', 'turnEnd'] as const) t.battle.timeline.modifiers.tick({ unit: 'jade', serial: 100 + serial, index: serial, at: 0, cycle: 1 }, phase)
    }
    expect(t.battle.timeline.modifiers.has('jade', E4_MODIFIER)).toBe(false)
  })
})

describe('Pawned Asset at turn starts (B1)', () => {
  it('+3 at the ally Collector\'s turn start only', () => {
    const t = setup()
    t.turn('a')
    t.skill('a')
    t.turn('b')
    t.turn('jade')
    expect(t.q('pawned_asset')).toBe(3)
    t.turn('a')
    expect(t.q('pawned_asset')).toBe(6)
  })

  it('counts a self Collector on the turn it ends', () => {
    const t = setup()
    t.skill('jade')
    for (let i = 0; i < 3; i++) t.turn('jade')
    expect(t.q('pawned_asset')).toBe(12)
    expect(t.q('has_debt_collector')).toBe(false)
  })

  it('not without B1', () => {
    const t = setup({ levels: { majorTraces: [false, true, true] } })
    t.skill('a')
    t.turn('a')
    expect(t.q('pawned_asset')).toBe(0)
  })
})

describe('Eidolons', () => {
  it('E1: 2 more Charge when a Collector attack hits 1 enemy, 1 more when 2, none when 3', () => {
    for (const [enemies, what, charge] of [[3, 'single', 3], [2, 'aoe', 3], [3, 'aoe', 3]] as const) {
      const t = setup({ eidolon: 1, enemies })
      t.skill('a')
      t.act('a', what)
      expect(t.q('charge')).toBeCloseTo(charge)
    }
    // Without the Collector state her own attack has no E1.
    const t = setup({ eidolon: 1, enemies: 1 })
    t.skill('a')
    t.act('jade', 'basic')
    expect(t.q('charge')).toBe(1)
  })

  it('E1 and E2 switches', () => {
    expect(setup({ eidolon: 0 }).conditionals()).toMatchObject({ e1FuaDmgBoost: false, e2CrBuff: false })
    expect(setup({ eidolon: 2 }).conditionals()).toMatchObject({ e1FuaDmgBoost: true, e2CrBuff: true, e4DefShredBuff: false })
  })

  it('E6: RES PEN while there is a Collector, and Jade has the state herself', () => {
    const t = setup({ eidolon: 6 })
    expect(t.conditionals().e6ResShredBuff).toBe(false)
    t.skill('a')
    expect(t.conditionals().e6ResShredBuff).toBe(true)
    const own = t.during(() => t.act('jade', 'basic'))
    // Blast on 3 enemies, Additional 27% on each, and no HP cost for her. E1: 3 hit, no extra.
    expect(sum(own, 'jade', 'EXTRA')).toBeCloseTo(0.81)
    expect(t.battle.party.get('jade').hp).toBeCloseTo(10_000)
    const ally = t.during(() => t.act('a', 'aoe'))
    expect(sum(ally, 'jade', 'EXTRA')).toBeCloseTo(0.81)
    expect(t.battle.party.get('a').hp).toBeCloseTo(9800)
    const before = t.q('pawned_asset')
    t.turn('jade')
    t.turn('a')
    expect(t.q('pawned_asset')).toBe(before + 6)
  })

  it('E6: Jade\'s Follow-Up deals the Additional DMG too', () => {
    const t = setup({ eidolon: 6, enemies: 5 })
    t.skill('a')
    t.act('a', 'aoe')
    const hits = t.during(() => t.act('a', 'aoe'))
    expect(t.fuas()).toBe(1)
    expect(sum(hits, 'jade', 'EXTRA')).toBeCloseTo(0.27 * 10)
  })
})

describe('levels and locked traces', () => {
  it('scales the multiples and injects the CRIT DMG difference per stack', () => {
    const t = setup({ levels: { abilities: { basic: 1, skill: 6, ult: 6, talent: 6 } }, enemies: 5 })
    t.skill('a')
    const hits = t.during(() => t.act('a', 'aoe'))
    expect(sum(hits, 'jade', 'EXTRA')).toBeCloseTo(5 * table.abilities.skill!.skills['131402']!.levels[5]![2]!)
    const injected = t.jade.attackerState(t.battle.primary).injectedBuffs!
    const perStack = table.abilities.talent!.skills['131404']!.levels[5]![0]! - 0.024
    expect(injected.find((b) => b.stat === 'CRIT_DMG')!.value).toBeCloseTo(perStack * t.q('pawned_asset'))
    const second = t.during(() => t.act('a', 'aoe'))
    expect(sum(second, 'jade', 'FUA')).toBeCloseTo(5 * table.abilities.talent!.skills['131404']!.levels[5]![4]!)
    const t2 = setup({ levels: { abilities: { ult: 6 } } })
    expect(sum(t2.during(() => t2.ult()), 'jade', 'ULT')).toBeCloseTo(3 * table.abilities.ult!.skills['131403']!.levels[5]![2]!)
  })

  it('cancels the ATK per stack without B3', () => {
    const t = setup({ levels: { majorTraces: [true, true, false] } })
    const atk = t.jade.attackerState(t.battle.primary).injectedBuffs!.find((b) => b.stat === 'ATK_PERCENT')!
    expect(atk.value).toBeCloseTo(-0.005 * 3)
    expect(setup().jade.attackerState('enemy1').injectedBuffs).toBeUndefined()
  })
})

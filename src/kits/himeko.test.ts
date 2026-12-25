import { describe, expect, it } from 'vitest'
import { Battle, type HitPart, type MemberSetup } from '../battle/battle'
import { battleOf, noBuild, noCone, profile } from '../equipment/setTestKit'
import type { EnemyProfile } from '../enemy/profile'
import type { EngineEvents } from '../engine'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels, type MemberLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { BURN, E1_MODIFIER, Himeko, himekoScalings, TECHNIQUE_DEBUFF } from './himeko'
import type { Kit } from './kit'

/** Per 100% of the multiple every hit is 1,000. */
const kernel: DamageKernel = {
  actionDamage(request: DamageRequest) {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, DOT: hit, BREAK: hit, ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 1000 * h.multiple, scaling: h.multiple })) }) })
  },
}

/** An ally with a single-target Basic ATK, a follow-up, and an action that does not attack. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Ice',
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
        follow: { kind: 'basic', canUse: () => true, use: act('follow', 'followUp', single) },
        support: { kind: 'skill', canUse: () => true, use: act('support', 'skill', undefined) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  equipment: { lightCone: noCone, sets: [] },
})

interface Options {
  eidolon?: number
  enemies?: number
  techniques?: boolean
  levels?: Partial<Pick<MemberLevels, 'abilities' | 'majorTraces'>>
  profile?: EnemyProfile
  /** Skip onBattleStart (no starting Charge). */
  noStart?: boolean
}

const table = loadLevelTable('1003', 0)!

function setup(options: Options = {}) {
  const e = options.eidolon ?? 0
  const levels = maxLevels(table, e)
  const me: MemberSetup = {
    ...member('himeko', Himeko, '1003', e),
    ...(options.levels && {
      levels: new LevelView(table, { ...levels, ...options.levels, abilities: { ...levels.abilities, ...options.levels.abilities } }, e),
    }),
  }
  const members = [me, member('a', Ally, 'ally')]
  const policy = members.map((m): Rule => ({ unit: m.key, use: 'basic', when: [] }))
  const battle: Battle = battleOf(members, policy, kernel, {
    start: { energy: 0, skillPoints: 3, techniques: options.techniques ?? false },
    enemyCount: options.enemies ?? 3,
    cycles: 1,
    ...(options.profile && { profile: options.profile }),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const kit = battle.member('himeko').instance
  if (!options.noStart) kit.onBattleStart?.({ techniques: options.techniques ?? false })
  const act = (who: string, what: string) => battle.member(who).instance.actions[what]!.use()
  const charge = () => kit.quantities!.charge!() as number
  const energy = () => battle.party.get('himeko').energy
  const conditionals = (enemy = battle.primary) => kit.attackerState(enemy).characterConditionals!
  const fuas = () => actions.filter((a) => a.action === 'talent_follow_up').length
  const during = (run: () => void) => {
    const from = dealt.length
    run()
    return dealt.slice(from)
  }
  let serial = 0
  const info = (unit: string) => {
    serial += 1
    return { unit, serial, index: serial, at: 0, cycle: 1 }
  }
  const tick = (unit: string, phase: 'turnStart' | 'turnEnd') => battle.timeline.modifiers.tick(info(unit), phase)
  const broke = (attacker: string) => battle.timeline.bus.emit('weaknessBroken', { enemy: battle.primary, attacker, element: 'Fire', at: 0, cycle: 1 })
  return { battle, kit, act, charge, energy, conditionals, fuas, during, tick, broke, dealt, actions }
}

const scalings = (list: EngineEvents['damageDealt'][], ability: string) =>
  list.filter((d) => d.attacker === 'himeko' && d.ability === ability).map((d) => d.scaling).sort((a, b) => a - b)
const total = (list: number[]) => list.reduce((a, b) => a + b, 0)

describe('Basic ATK and Skill', () => {
  it('Basic: 100% (110% from E3), +1 SP, 20 energy', () => {
    for (const [eidolon, multiple] of [[0, 1], [3, 1.1]] as const) {
      const t = setup({ eidolon })
      t.battle.spendSkillPoints(1)
      const hits = t.during(() => t.act('himeko', 'basic'))
      expect(scalings(hits, 'BASIC')).toEqual([multiple])
      expect(t.battle.skillPoints).toBe(3)
      expect(t.energy()).toBe(20)
    }
  })

  it('Skill: -1 SP, 30 energy, 200% and 80% adjacent (220% / 88% from E3)', () => {
    for (const [eidolon, main, side] of [[0, 2, 0.8], [3, 2.2, 0.88]] as const) {
      const t = setup({ eidolon, noStart: true })
      const hits = t.during(() => t.act('himeko', 'skill'))
      const got = scalings(hits, 'SKILL')
      const sides = t.battle.adjacentEnemies(t.battle.primary).length
      expect(got).toHaveLength(1 + sides)
      expect(total(got)).toBeCloseTo(main + sides * side)
      expect(Math.max(...got)).toBeCloseTo(main)
      expect(t.battle.skillPoints).toBe(2)
      expect(t.energy()).toBe(30)
    }
  })

  it('takes toughness: 30 Basic, 60 / 30 Skill, 60 Ultimate, 30 Follow-Up', () => {
    const t = setup({ noStart: true })
    const primary = t.battle.primary
    const [side] = t.battle.adjacentEnemies(primary)
    const bar = (id: string) => t.battle.enemies.toughness(id)
    const full = bar(primary)
    t.act('himeko', 'basic')
    expect(full - bar(primary)).toBeCloseTo(30)
    t.act('himeko', 'skill')
    expect(full - bar(primary)).toBeCloseTo(90)
    expect(full - bar(side!)).toBeCloseTo(30)
    t.battle.party.setEnergy('himeko', 120)
    t.act('himeko', 'ultimate')
    expect(full - bar(primary)).toBeCloseTo(150)
  })

  it('is level-dependent: a Skill at level 1 deals the level 1 multiple', () => {
    const t = setup({ levels: { abilities: { basic: 6, skill: 1, ult: 10, talent: 10 } }, noStart: true })
    const got = scalings(t.during(() => t.act('himeko', 'skill')), 'SKILL')
    expect(Math.max(...got)).toBeLessThan(2)
  })
})

describe('Ultimate', () => {
  it('needs 120 energy, gives back 5, 230% to all (248.4% from E5)', () => {
    for (const [eidolon, multiple] of [[0, 2.3], [5, 2.484]] as const) {
      const t = setup({ eidolon, noStart: true })
      t.battle.party.setEnergy('himeko', 119)
      expect(t.kit.actions.ultimate!.canUse()).toBe(false)
      t.battle.party.setEnergy('himeko', 120)
      expect(t.kit.actions.ultimate!.canUse()).toBe(true)
      const hits = t.during(() => t.act('himeko', 'ultimate'))
      expect(scalings(hits, 'ULT')).toEqual([multiple, multiple, multiple].map((m) => expect.closeTo(m)))
      expect(t.energy()).toBe(5)
    }
  })

  it('E6 adds 2 hits of 40% of the multiple on random enemies, without toughness', () => {
    for (const enemies of [1, 3, 5]) {
      const t = setup({ eidolon: 6, enemies, noStart: true })
      t.battle.party.setEnergy('himeko', 120)
      const full = t.battle.enemies.toughness(t.battle.primary)
      const hits = t.during(() => t.act('himeko', 'ultimate'))
      expect(total(scalings(hits, 'ULT'))).toBeCloseTo(2.484 * (enemies + 0.8))
      expect(full - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(60)
      expect(t.conditionals().e6UltExtraHits).toBe(0)
    }
  })

  it('the scalings table has the eidolon levels', () => {
    expect(himekoScalings(2)).toEqual({ basic: 1, skill: 2, skillAdjacent: 0.8, ult: 2.3, fua: 1.4 })
    expect(himekoScalings(5)).toEqual({ basic: 1.1, skill: 2.2, skillAdjacent: 0.88, ult: 2.484, fua: 1.54 })
  })
})

describe('Charge', () => {
  it('starts at 1, gains 1 per Weakness Break by anyone, holds at most 3', () => {
    const t = setup()
    expect(t.charge()).toBe(1)
    t.broke('a')
    expect(t.charge()).toBe(2)
    t.broke('himeko')
    t.broke('a')
    expect(t.charge()).toBe(3)
  })

  it('a real break by her attack counts once', () => {
    const t = setup()
    t.battle.enemies.reduceToughness(t.battle.primary, t.battle.enemies.toughness(t.battle.primary) - 1)
    t.act('himeko', 'basic')
    expect(t.charge()).toBe(2)
  })

  it('E4: an enemy her Skill breaks gives 1 more; her Basic and allies do not', () => {
    for (const [eidolon, ability, expected] of [[4, 'skill', 2], [3, 'skill', 1], [4, 'basic', 1]] as const) {
      const t = setup({ eidolon, enemies: 1, noStart: true })
      t.battle.enemies.reduceToughness(t.battle.primary, t.battle.enemies.toughness(t.battle.primary) - 1)
      t.act('himeko', ability)
      expect(t.charge()).toBe(expected)
    }
    const t = setup({ eidolon: 4 })
    t.broke('a')
    expect(t.charge()).toBe(2)
  })
})

describe('Talent Follow-Up', () => {
  const full = (options: Options = {}) => {
    const t = setup(options)
    t.broke('a')
    t.broke('a')
    return t
  }

  it('launches after an ally attacks when fully charged: 140% to all (154% from E5), +10 energy, Charge to 0', () => {
    for (const [eidolon, multiple] of [[0, 1.4], [5, 1.54]] as const) {
      const t = full({ eidolon })
      const bar = t.battle.enemies.toughness(t.battle.primary)
      const hits = t.during(() => t.act('a', 'basic'))
      expect(t.fuas()).toBe(1)
      expect(scalings(hits, 'FUA')).toHaveLength(3)
      expect(total(scalings(hits, 'FUA'))).toBeCloseTo(3 * multiple)
      expect(bar - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(30)
      expect(t.charge()).toBe(0)
      expect(t.energy()).toBe(10)
    }
  })

  it('does not launch under 3 Charges or after an action that does not attack', () => {
    const t = setup()
    t.broke('a')
    t.act('a', 'basic')
    expect(t.fuas()).toBe(0)
    t.broke('a')
    t.act('a', 'support')
    expect(t.fuas()).toBe(0)
    t.act('a', 'follow')
    expect(t.fuas()).toBe(1)
  })

  it('her own attack sets it off; its own breaks wait for the next attack', () => {
    const t = full({ enemies: 1 })
    t.battle.enemies.reduceToughness(t.battle.primary, t.battle.enemies.toughness(t.battle.primary) - 40)
    t.act('himeko', 'basic')
    expect(t.fuas()).toBe(1)
    // The Follow-Up's 30 toughness broke the enemy: 1 Charge, no second launch.
    expect(t.charge()).toBe(1)
  })
})

describe('B1 Burn and B2', () => {
  it('her attacks Burn what they hit; an ally attack does not; without B1 none', () => {
    const t = setup({ noStart: true })
    t.act('a', 'basic')
    expect(t.battle.dots.chance(t.battle.primary, 'burn')).toBe(0)
    t.act('himeko', 'basic')
    expect(t.battle.dots.chance(t.battle.primary, 'burn')).toBeCloseTo(1)
    const locked = setup({ levels: { majorTraces: [false, true, true] } })
    locked.act('himeko', 'basic')
    expect(locked.battle.dots.chance(locked.battle.primary, 'burn')).toBe(0)
  })

  it('lasts 2 turns, counted at the start of the enemy turn', () => {
    const t = setup({ noStart: true })
    const enemy = t.battle.primary
    t.act('himeko', 'basic')
    t.tick(enemy, 'turnStart')
    t.tick(enemy, 'turnEnd')
    t.tick(enemy, 'turnEnd')
    expect(t.battle.timeline.modifiers.has(enemy, BURN)).toBe(true)
    t.tick(enemy, 'turnStart')
    expect(t.battle.timeline.modifiers.has(enemy, BURN)).toBe(false)
  })

  it('an E6 random hit Burns with the chance it reached the enemy', () => {
    const t = setup({ eidolon: 6, noStart: true, enemies: 5 })
    t.battle.party.setEnergy('himeko', 120)
    t.act('himeko', 'ultimate')
    for (const enemy of t.battle.enemies.ids) expect(t.battle.dots.chance(enemy, 'burn')).toBeCloseTo(1)
  })

  it('B2 is on only against a Burning enemy', () => {
    const t = setup({ noStart: true })
    expect(t.conditionals().targetBurned).toBe(false)
    t.act('himeko', 'basic')
    expect(t.conditionals().targetBurned).toBe(true)
    const locked = setup({ levels: { majorTraces: [true, false, true] } })
    locked.act('himeko', 'basic')
    expect(locked.conditionals().targetBurned).toBe(false)
  })
})

describe('B3, E1, E2', () => {
  it('B3 is on at 80% HP or more', () => {
    const t = setup()
    expect(t.conditionals().selfCurrentHp80Percent).toBe(true)
    t.battle.party.consumeHp('himeko', 2000)
    expect(t.conditionals().selfCurrentHp80Percent).toBe(true)
    t.battle.party.consumeHp('himeko', 1)
    expect(t.conditionals().selfCurrentHp80Percent).toBe(false)
    expect(setup({ levels: { majorTraces: [true, true, false] } }).conditionals().selfCurrentHp80Percent).toBe(false)
  })

  it('E1: SPD +20% for 2 of her turns from the Follow-Up, counted at turn end', () => {
    for (const eidolon of [0, 1]) {
      const t = setup({ eidolon })
      t.broke('a')
      t.broke('a')
      t.act('a', 'basic')
      const has = () => t.battle.timeline.modifiers.has('himeko', E1_MODIFIER)
      expect(has()).toBe(eidolon === 1)
      if (eidolon === 0) continue
      expect(t.battle.timeline.modifiers.spdPct('himeko')).toBeCloseTo(0.2)
      expect(t.conditionals().e1TalentSpdBuff).toBe(true)
      t.tick('himeko', 'turnStart')
      t.tick('himeko', 'turnEnd')
      t.tick('himeko', 'turnStart')
      expect(has()).toBe(true)
      t.tick('himeko', 'turnEnd')
      expect(has()).toBe(false)
    }
  })

  it('E1 won during her own turn lasts two more of her turns', () => {
    const t = setup({ eidolon: 1 })
    const now = { unit: 'himeko', serial: 99, index: 1, at: 0, cycle: 1 }
    const clock = t.battle.timeline as unknown as { active: typeof now | undefined }
    clock.active = now
    t.broke('a')
    t.broke('a')
    t.act('himeko', 'basic')
    clock.active = undefined
    t.battle.timeline.modifiers.tick(now, 'turnEnd')
    t.tick('himeko', 'turnEnd')
    expect(t.battle.timeline.modifiers.has('himeko', E1_MODIFIER)).toBe(true)
    t.tick('himeko', 'turnEnd')
    expect(t.battle.timeline.modifiers.has('himeko', E1_MODIFIER)).toBe(false)
  })

  it('E2 is on at 50% enemy HP or less, and refuses a profile without HP', () => {
    const t = setup({ eidolon: 2, profile: { ...profile, hp: 10_000 } })
    expect(t.conditionals().e2EnemyHp50DmgBoost).toBe(false)
    t.battle.enemies.takeDamage(t.battle.primary, 4999)
    expect(t.conditionals().e2EnemyHp50DmgBoost).toBe(false)
    t.battle.enemies.takeDamage(t.battle.primary, 1)
    expect(t.conditionals().e2EnemyHp50DmgBoost).toBe(true)
    const e1 = setup({ eidolon: 1, profile: { ...profile, hp: 10_000 } })
    e1.battle.enemies.takeDamage(e1.battle.primary, 9000)
    expect(e1.conditionals().e2EnemyHp50DmgBoost).toBe(false)
    expect(() => setup({ eidolon: 2, profile: { ...profile, hp: undefined } }).conditionals()).toThrow(/hp/)
    expect(setup({ profile: { ...profile, hp: undefined } }).conditionals().e2EnemyHp50DmgBoost).toBe(false)
  })
})

describe('Technique', () => {
  it('gives Fire Vulnerability for 2 enemy turns, counted at turn start; it deals no damage', () => {
    const t = setup({ techniques: true, enemies: 5 })
    expect(t.dealt).toHaveLength(0)
    const enemy = t.battle.enemies.ids[4]!
    expect(t.kit.attackerState(enemy).injectedBuffs).toEqual([expect.objectContaining({ stat: 'VULNERABILITY', value: 0.1, target: 'team' })])
    // An Ice ally is not affected.
    expect(t.kit.teammateState(t.battle.member('a'), enemy).injectedBuffs).toBeUndefined()
    expect(t.kit.teammateState(t.battle.member('himeko'), enemy).injectedBuffs).toHaveLength(1)
    t.tick(enemy, 'turnStart')
    t.tick(enemy, 'turnEnd')
    t.tick(enemy, 'turnEnd')
    expect(t.battle.timeline.modifiers.has(enemy, TECHNIQUE_DEBUFF)).toBe(true)
    t.tick(enemy, 'turnStart')
    expect(t.battle.timeline.modifiers.has(enemy, TECHNIQUE_DEBUFF)).toBe(false)
    expect(t.kit.attackerState(enemy).injectedBuffs).toBeUndefined()
  })

  it('off without techniques', () => {
    const t = setup()
    expect(t.battle.timeline.modifiers.has(t.battle.primary, TECHNIQUE_DEBUFF)).toBe(false)
  })
})

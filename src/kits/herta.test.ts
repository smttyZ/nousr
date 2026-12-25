import { describe, expect, it } from 'vitest'
import { Battle, type HitPart, type MemberSetup } from '../battle/battle'
import { battleOf, noBuild, noCone, profile } from '../equipment/setTestKit'
import type { EnemyProfile } from '../enemy/profile'
import type { EngineEvents } from '../engine'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels, type MemberLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { E6_MODIFIER, Herta, hertaScalings, TECHNIQUE_MODIFIER } from './herta'
import type { Kit } from './kit'

/** Per 100% of the multiple every hit is 1,000. */
const kernel: DamageKernel = {
  actionDamage(request: DamageRequest) {
    const hit = [{ damage: 1000, scaling: 1 }]
    const basic = request.attacker.characterConditionals?.enemyHpLte50 === true ? [...hit, { damage: 400, scaling: 0.4 }] : hit
    return fakeResult({ BASIC: basic, SKILL: hit, ULT: hit, FUA: hit, DOT: hit, BREAK: hit, ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 1000 * h.multiple, scaling: h.multiple })) }) })
  },
}

/** An ally with a single-target Basic ATK and an AoE. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (name: string, part: HitPart) => () =>
      battle.performAction(self.key, name, 'basic', () => {
        battle.attack({ attacker: self.key, ability: 'BASIC', parts: [part] })
      })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic', { shape: 'single', scaling: 1, hit: 0 }) },
        aoe: { kind: 'basic', canUse: () => true, use: act('aoe', { shape: 'aoe', scaling: 1, hit: 0 }) },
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
  hp?: number
  profile?: EnemyProfile
}

const table = loadLevelTable('1013', 0)!
const HP = 100_000

function setup(options: Options = {}) {
  const e = options.eidolon ?? 0
  const levels = maxLevels(table, e)
  const me: MemberSetup = {
    ...member('herta', Herta, '1013', e),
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
    profile: options.profile ?? { ...profile, hp: options.hp ?? HP },
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const kit = battle.member('herta').instance
  kit.onBattleStart?.({ techniques: options.techniques ?? false })
  const act = (who: string, what: string) => battle.member(who).instance.actions[what]!.use()
  const q = (name: string) => kit.quantities![name]!() as number
  const energy = () => battle.party.get('herta').energy
  const conditionals = (enemy = battle.primary) => kit.attackerState(enemy).characterConditionals!
  const fuas = () => actions.filter((a) => a.action === 'talent_follow_up').length
  const during = (run: () => void) => {
    const from = dealt.length
    run()
    return dealt.slice(from)
  }
  /** Leaves `enemy` with `left` HP. */
  const hpTo = (enemy: string, left: number) => battle.enemies.takeDamage(enemy, battle.enemies.hp(enemy) - left)
  let serial = 0
  const tick = (unit: string, phase: 'turnStart' | 'turnEnd') => {
    serial += 1
    battle.timeline.modifiers.tick({ unit, serial, index: serial, at: 0, cycle: 1 }, phase)
  }
  return { battle, kit, act, q, energy, conditionals, fuas, during, hpTo, tick, dealt, actions }
}

const scalings = (list: EngineEvents['damageDealt'][], ability: string) =>
  list.filter((d) => d.attacker === 'herta' && d.ability === ability).map((d) => d.scaling)
const total = (list: number[]) => list.reduce((a, b) => a + b, 0)

describe('abilities', () => {
  it('Basic: 100% (110% from E3), +1 SP, 20 energy, toughness 30', () => {
    for (const [eidolon, multiple] of [[0, 1], [3, 1.1]] as const) {
      const t = setup({ eidolon })
      t.battle.spendSkillPoints(1)
      const full = t.battle.enemies.toughness(t.battle.primary)
      const hits = t.during(() => t.act('herta', 'basic'))
      expect(scalings(hits, 'BASIC')).toEqual([expect.closeTo(multiple)])
      expect(full - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(30)
      expect(t.battle.skillPoints).toBe(3)
      expect(t.energy()).toBe(20)
    }
  })

  it('Skill: -1 SP, 30 energy, two hits of 30% and 70% of 100% (110% from E3) on all, toughness 30', () => {
    for (const [eidolon, multiple] of [[0, 1], [3, 1.1]] as const) {
      const t = setup({ eidolon, enemies: 5 })
      const full = t.battle.enemies.toughness(t.battle.primary)
      const hits = t.during(() => t.act('herta', 'skill'))
      expect(scalings(hits, 'SKILL')).toHaveLength(10)
      expect(total(scalings(hits, 'SKILL'))).toBeCloseTo(5 * multiple)
      expect(scalings(hits, 'SKILL')[0]).toBeCloseTo(0.3 * multiple)
      expect(full - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(30)
      expect(t.battle.skillPoints).toBe(2)
      expect(t.energy()).toBe(30)
    }
  })

  it('the second Skill hit sees the HP after the first', () => {
    const t = setup({ enemies: 1 })
    t.hpTo(t.battle.primary, 0.5 * HP + 100)
    const seen: boolean[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.conditionals().enemyHpGte50 as boolean))
    const before = t.conditionals().enemyHpGte50
    t.act('herta', 'skill')
    expect(before).toBe(true)
    expect(seen[0]).toBe(false)
  })

  it('Ultimate: needs 110 energy, +5, 200% (216% from E5) on all, toughness 60', () => {
    for (const [eidolon, multiple] of [[0, 2], [5, 2.16]] as const) {
      const t = setup({ eidolon })
      t.battle.party.setEnergy('herta', 109)
      expect(t.kit.actions.ultimate!.canUse()).toBe(false)
      t.battle.party.setEnergy('herta', 110)
      const full = t.battle.enemies.toughness(t.battle.primary)
      const hits = t.during(() => t.act('herta', 'ultimate'))
      expect(scalings(hits, 'ULT')).toHaveLength(3)
      expect(total(scalings(hits, 'ULT'))).toBeCloseTo(3 * multiple)
      expect(full - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(60)
      expect(t.energy()).toBe(5)
    }
  })

  it('scalings by eidolon', () => {
    expect(hertaScalings(2)).toEqual({ basic: 1, skill: 1, ult: 2, fua: 0.4 })
    expect(hertaScalings(5)).toEqual({ basic: 1.1, skill: 1.1, ult: 2.16, fua: 0.43 })
  })

  it('refuses an enemy profile without HP', () => {
    const t = setup({ profile: { ...profile, hp: undefined } })
    expect(() => t.act('herta', 'basic')).toThrow(/hp/)
  })
})

describe('Talent', () => {
  it('an ally attack that brings an enemy to 50% launches one spin: 40% (43% from E5) on all, 5 energy, 15 toughness', () => {
    for (const [eidolon, multiple] of [[0, 0.4], [5, 0.43]] as const) {
      const t = setup({ eidolon })
      t.hpTo(t.battle.primary, 0.5 * HP + 1000)
      const full = t.battle.enemies.toughness(t.battle.primary)
      const hits = t.during(() => t.act('a', 'basic'))
      expect(t.fuas()).toBe(1)
      expect(scalings(hits, 'FUA')).toHaveLength(3)
      expect(total(scalings(hits, 'FUA'))).toBeCloseTo(3 * multiple)
      expect(t.energy()).toBe(5)
      expect(full - t.battle.enemies.toughness(t.battle.primary)).toBeCloseTo(15)
    }
  })

  it('does not launch above 50%, and counts each enemy once', () => {
    const t = setup()
    t.hpTo(t.battle.primary, 0.5 * HP + 1001)
    t.act('a', 'basic')
    expect(t.fuas()).toBe(0)
    t.act('a', 'basic')
    expect(t.fuas()).toBe(1)
    t.act('a', 'basic')
    expect(t.fuas()).toBe(1)
    expect(t.q('enemies_at_half')).toBe(1)
  })

  it('enemies crossing together are one Follow-Up with a spin each', () => {
    const t = setup({ enemies: 5 })
    for (const enemy of t.battle.enemies.ids) t.hpTo(enemy, 0.5 * HP + 500)
    const hits = t.during(() => t.act('a', 'aoe'))
    expect(t.fuas()).toBe(1)
    expect(scalings(hits, 'FUA')).toHaveLength(25)
    expect(t.energy()).toBe(25)
    expect(t.q('pending_spins')).toBe(0)
  })

  it('a crossing made by a spin adds a spin to the same Follow-Up', () => {
    const t = setup()
    const [first, second] = t.battle.enemies.ids.filter((id) => id !== t.battle.primary)
    t.hpTo(t.battle.primary, 0.5 * HP + 500)
    t.hpTo(first!, 0.5 * HP + 300)
    t.hpTo(second!, 0.5 * HP + 700)
    const hits = t.during(() => t.act('a', 'basic'))
    expect(t.fuas()).toBe(1)
    expect(scalings(hits, 'FUA')).toHaveLength(9)
    expect(t.q('enemies_at_half')).toBe(3)
  })

  it('a DoT marks the enemy but does not count', () => {
    const t = setup()
    t.hpTo(t.battle.primary, 0.5 * HP)
    t.battle.timeline.bus.emit('damageDealt', { attacker: 'a', enemy: t.battle.primary, ability: 'DOT', scaling: 1, damage: 1, chance: 1, at: 0, cycle: 1 })
    expect(t.q('pending_spins')).toBe(0)
    t.act('a', 'basic')
    expect(t.fuas()).toBe(0)
    expect(t.q('enemies_at_half')).toBe(1)
  })
})

describe('traces, eidolons, technique', () => {
  it('the HP conditions switch at 50%', () => {
    const t = setup({ eidolon: 1 })
    expect(t.conditionals()).toMatchObject({ enemyHpGte50: true, enemyHpLte50: false })
    t.hpTo(t.battle.primary, 0.5 * HP)
    expect(t.conditionals()).toMatchObject({ enemyHpGte50: true, enemyHpLte50: true })
    t.hpTo(t.battle.primary, 0.5 * HP - 1)
    expect(t.conditionals()).toMatchObject({ enemyHpGte50: false, enemyHpLte50: true })
    expect(setup().conditionals().enemyHpLte50).toBe(false)
  })

  it('without B1 the 25% Fribbels always adds is taken back, only at 50% HP or more', () => {
    const t = setup({ levels: { majorTraces: [false, true, true] } })
    expect(t.kit.attackerState(t.battle.primary).injectedBuffs).toEqual([expect.objectContaining({ stat: 'DMG_PERCENT', value: -0.25, damageType: 'SKILL' })])
    t.hpTo(t.battle.primary, 0.4 * HP)
    expect(t.kit.attackerState(t.battle.primary).injectedBuffs).toBeUndefined()
    expect(setup().kit.attackerState(t.battle.primary).injectedBuffs).toBeUndefined()
  })

  it('B3: on against a Frozen enemy only', () => {
    const t = setup()
    expect(t.conditionals().targetFrozen).toBe(false)
    t.battle.enemies.freeze(t.battle.primary)
    expect(t.conditionals().targetFrozen).toBe(true)
    const locked = setup({ levels: { majorTraces: [true, true, false] } })
    locked.battle.enemies.freeze(locked.battle.primary)
    expect(locked.conditionals().targetFrozen).toBe(false)
  })

  it('E1: 40% Additional DMG on a Basic ATK against an enemy at 50% or less before the hit', () => {
    for (const [eidolon, left, expected] of [[0, 0.4, 1], [1, 0.4, 1.4], [1, 0.5, 1.4], [1, 0.501, 1]] as const) {
      const t = setup({ eidolon, enemies: 1 })
      t.hpTo(t.battle.primary, left * HP)
      const hits = t.during(() => t.act('herta', 'basic'))
      expect(total(scalings(hits, 'BASIC'))).toBeCloseTo(expected)
    }
  })

  it('E2: a stack per spin, at most 5, only from E2', () => {
    for (const [eidolon, stacks] of [[1, 0], [2, 3]] as const) {
      const t = setup({ eidolon })
      for (const enemy of t.battle.enemies.ids) t.hpTo(enemy, 0.5 * HP + 100)
      t.act('a', 'aoe')
      expect(t.q('e2_stacks')).toBe(stacks)
      expect(t.conditionals().e2TalentCritStacks).toBe(stacks)
    }
    const many = setup({ eidolon: 2, enemies: 5 })
    for (const enemy of many.battle.enemies.ids) many.hpTo(enemy, 0.5 * HP + 100)
    many.act('a', 'aoe')
    expect(many.q('e2_stacks')).toBe(5)
  })

  it('E6: ATK for 1 turn after the Ultimate, gone at the end of the turn it was used in', () => {
    for (const eidolon of [5, 6]) {
      const t = setup({ eidolon })
      t.battle.party.setEnergy('herta', 110)
      t.act('herta', 'ultimate')
      expect(t.conditionals().e6UltAtkBuff).toBe(eidolon === 6)
      t.tick('herta', 'turnStart')
      expect(t.battle.timeline.modifiers.has('herta', E6_MODIFIER)).toBe(eidolon === 6)
      t.tick('herta', 'turnEnd')
      expect(t.battle.timeline.modifiers.has('herta', E6_MODIFIER)).toBe(false)
    }
  })

  it('E6 used during her own turn ends with that turn', () => {
    const t = setup({ eidolon: 6 })
    const now = { unit: 'herta', serial: 99, index: 1, at: 0, cycle: 1 }
    const clock = t.battle.timeline as unknown as { active: typeof now | undefined }
    clock.active = now
    t.battle.party.setEnergy('herta', 110)
    t.act('herta', 'ultimate')
    clock.active = undefined
    t.battle.timeline.modifiers.tick(now, 'turnEnd')
    expect(t.battle.timeline.modifiers.has('herta', E6_MODIFIER)).toBe(false)
  })

  it('Technique: ATK buff for 3 turns, counted at turn end', () => {
    const t = setup({ techniques: true })
    expect(t.dealt).toHaveLength(0)
    for (let i = 0; i < 2; i++) {
      t.tick('herta', 'turnStart')
      t.tick('herta', 'turnEnd')
    }
    t.tick('herta', 'turnStart')
    expect(t.conditionals().techniqueBuff).toBe(true)
    t.tick('herta', 'turnEnd')
    expect(t.battle.timeline.modifiers.has('herta', TECHNIQUE_MODIFIER)).toBe(false)
    expect(setup().conditionals().techniqueBuff).toBe(false)
  })
})

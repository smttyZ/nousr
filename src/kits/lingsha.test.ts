import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Element } from '../scenario/types'
import type { Kit } from './kit'
import { BEFOG, E1_DEF_DOWN, E2_BE, ECHO_CD, FUYUAN_SPD, fuyuanId, Lingsha, lingshaScalings } from './lingsha'

const base = loadEnemyProfile('generic-moc')
const profile = { ...base, atk: 0 }
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ATK = 2000
const STATS = { ...ZERO_STATS, ATK, OHB: 0.2 }
/** Damage per 100% of a hit, and each heal hit's amount (the level-maximum formula with OHB 0.2, at E0). */
const RATE = 1000
const HEAL = { SKILL_HEAL: (0.14 * ATK + 420) * 1.2, ULT_HEAL: (0.12 * ATK + 360) * 1.2, FUA_HEAL: (0.12 * ATK + 360) * 1.2 }
const FUYUAN = fuyuanId('ling')

function recording() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: RATE, scaling: 1 }]
      const heal = (amount: number) => [{ damage: amount, output: 'HEAL' as const }]
      return fakeResult({
        BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: hit,
        SKILL_HEAL: heal(HEAL.SKILL_HEAL), ULT_HEAL: heal(HEAL.ULT_HEAL), FUA_HEAL: heal(HEAL.FUA_HEAL),
      }, STATS)
    },
  }
  return { kernel, requests }
}

const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 100,
  create: () => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, kit: Kit, eidolon: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd: 1 },
  kernel: { unit: { characterId: kit.characterId === 'ally' ? key : kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

function setup(options: { eidolon?: number, enemyCount?: number, weaknesses?: 'all' | Element[], techniques?: boolean, levels?: LevelView } = {}) {
  const { kernel, requests } = recording()
  const battle = new Battle({
    members: [member('ling', Lingsha, options.eidolon ?? 0, options.levels), member('a', ally, 0)],
    policy: [{ unit: 'ling', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemyCount ?? 1,
    weaknesses: options.weaknesses ?? 'all',
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  battle.timeline.bus.on('healed', (h) => healed.push(h))
  const ling = battle.member('ling')
  if (options.techniques) ling.instance.onBattleStart!({ techniques: true })
  const use = (action: 'basic' | 'skill' | 'ultimate') => ling.instance.actions[action]!.use()
  const ult = () => {
    battle.party.setEnergy('ling', 110)
    use('ultimate')
  }
  const read = (name: string) => ling.instance.quantities![name]!()
  /** Takes turns until `unit` has taken one; returns it. */
  const stepUntil = (unit: string, during?: () => void): TurnInfo => {
    for (let i = 0; i < 2000; i++) {
      let seen: TurnInfo | undefined
      battle.timeline.step((turn) => {
        seen = turn
        if (turn.unit === unit) during?.()
        ;(battle as unknown as { takeTurn(t: TurnInfo): void }).takeTurn(turn)
      })
      if (seen?.unit === unit) return seen
    }
    throw new Error(`${unit} took no turn`)
  }
  const gauge = () => battle.timeline.gauge(FUYUAN)
  const total = (ability: string) => dealt.filter((d) => d.ability === ability).reduce((n, d) => n + d.scaling, 0)
  const hurt = (unit: string, amount: number) => battle.party.takeDamage(unit, amount, 'enemy1')
  return { battle, ling, dealt, actions, healed, requests, use, ult, read, stepUntil, gauge, total, hurt }
}

describe('scalings', () => {
  it('follow the eidolon', () => {
    expect(lingshaScalings(0)).toEqual({ basic: 1, skill: 0.8, ult: 1.5, fuyuan: 0.75, befog: 0.25 })
    expect(lingshaScalings(3)).toEqual({ basic: 1, skill: 0.8, ult: 1.62, fuyuan: 0.825, befog: 0.27 })
    expect(lingshaScalings(5)).toEqual({ basic: 1.1, skill: 0.88, ult: 1.62, fuyuan: 0.825, befog: 0.27 })
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic: 30 toughness, +30 energy with B2, +1 SP', () => {
    const t = setup()
    t.use('basic')
    expect(t.total('BASIC')).toBeCloseTo(1, 9)
    expect(t.battle.party.get('ling').energy).toBeCloseTo(30, 9)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.enemies.toughness('enemy1')).toBeCloseTo(profile.toughness - 30, 9)
  })

  it('Skill: AoE, 1 SP, 30 energy, heals all, summons Fuyuan with 3 actions, advanced 20%', () => {
    const t = setup({ enemyCount: 2 })
    t.hurt('a', 5000)
    t.hurt('ling', 5000)
    t.use('skill')
    expect(t.total('SKILL')).toBeCloseTo(1.6, 9)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.party.get('ling').energy).toBeCloseTo(30, 9)
    expect(t.battle.party.get('a').hp).toBeCloseTo(5000 + HEAL.SKILL_HEAL, 6)
    expect(t.battle.party.get('ling').hp).toBeCloseTo(5000 + HEAL.SKILL_HEAL, 6)
    expect(t.battle.isSummon(FUYUAN)).toBe(true)
    expect(t.battle.timeline.spd(FUYUAN)).toBe(FUYUAN_SPD)
    expect(t.read('fuyuan_count')).toBe(3)
    expect(t.gauge()).toBeCloseTo(8000, 6)
    expect(t.battle.enemies.toughness('enemy2')).toBeCloseTo(profile.toughness - 30, 9)
  })

  it('a second Skill adds 3, capped at 5, and advances again', () => {
    const t = setup()
    t.use('skill')
    t.use('skill')
    expect(t.read('fuyuan_count')).toBe(5)
    expect(t.gauge()).toBeCloseTo(6000, 6)
  })
})

describe('Fuyuan', () => {
  it('acts as a summon follow-up: AoE and one random hit of 75%, heals all, uses one count, and leaves at 0', () => {
    const t = setup({ enemyCount: 3 })
    t.use('skill')
    t.hurt('a', 3000)
    const before = t.total('FUA')
    t.stepUntil(FUYUAN)
    // 3 enemies x 0.75, and one random hit of 0.75.
    expect(t.total('FUA') - before).toBeCloseTo(0.75 * 4, 9)
    const action = t.actions.at(-1)!
    expect([action.action, action.kind, action.summon]).toEqual(['fuyuan', 'followUp', FUYUAN])
    expect(t.healed.filter((h) => h.unit === 'a').at(-1)!.amount).toBeCloseTo(HEAL.FUA_HEAL, 6)
    expect(t.read('fuyuan_count')).toBe(2)
    t.stepUntil(FUYUAN)
    expect(t.battle.isSummon(FUYUAN)).toBe(true)
    t.stepUntil(FUYUAN)
    expect(t.battle.isSummon(FUYUAN)).toBe(false)
    expect(t.battle.timeline.has(FUYUAN)).toBe(false)
    t.use('skill')
    expect(t.read('fuyuan_count')).toBe(3)
  })

  it('the random hit prefers an unbroken Fire-weak enemy and takes 30 toughness from it', () => {
    const t = setup({ enemyCount: 2 })
    t.use('skill')
    t.battle.enemies.reduceToughness('enemy1', profile.toughness)
    t.battle.timeline.advance(FUYUAN, 1)
    const left = t.battle.enemies.toughness('enemy2')
    const from = t.dealt.length
    t.stepUntil(FUYUAN)
    // The AoE hit takes 30, the random hit another 30, both off enemy2 only (enemy1 recovers at its own turn, so read right away).
    const random = t.dealt.slice(from).filter((d) => d.enemy === 'enemy2')
    expect(random.reduce((n, d) => n + d.scaling, 0)).toBeCloseTo(1.5, 9)
    expect(left - t.battle.enemies.toughness('enemy2')).toBeCloseTo(60, 9)
  })

  it('splits the random hit when nothing is Fire-weak', () => {
    const t = setup({ enemyCount: 2, weaknesses: ['Ice'] })
    t.use('skill')
    t.battle.enemies.reduceToughness('enemy1', profile.toughness)
    t.battle.timeline.advance(FUYUAN, 1)
    const from = t.dealt.length
    t.stepUntil(FUYUAN)
    const fua = t.dealt.slice(from).filter((d) => d.ability === 'FUA')
    for (const enemy of ['enemy1', 'enemy2']) {
      expect(fua.filter((d) => d.enemy === enemy).reduce((n, d) => n + d.scaling, 0)).toBeCloseTo(0.75 * 1.5, 9)
    }
  })

  it('leaves with Lingsha', () => {
    const t = setup()
    t.use('skill')
    t.hurt('ling', 1e9)
    expect(t.battle.timeline.has(FUYUAN)).toBe(false)
  })
})

describe('Ultimate', () => {
  it('costs 110, gives 5, Befogs every enemy for 2 of its turns, hits 150%, heals all, advances Fuyuan 100%', () => {
    const t = setup({ enemyCount: 2 })
    t.use('skill')
    t.hurt('a', 5000)
    t.ult()
    expect(t.battle.party.get('ling').energy).toBeCloseTo(5, 9)
    expect(t.total('ULT')).toBeCloseTo(3, 9)
    expect(t.battle.party.get('a').hp).toBeCloseTo(Math.min(10_000, 5000 + HEAL.ULT_HEAL), 6)
    expect(t.gauge()).toBeCloseTo(0, 6)
    const befog = t.battle.timeline.modifiers.get('enemy2', BEFOG)!
    expect(befog.debuff).toBe(true)
    // Befog is up before the Ultimate's own damage is priced.
    expect(t.requests.findLast((r) => r.attacker.characterId === '1222')!.attacker.characterConditionals!.befogState).toBe(true)
    expect(t.battle.enemies.toughness('enemy2')).toBeCloseTo(profile.toughness - 30 - 60, 9)
    // Counted at the end of the enemy's turns.
    t.stepUntil('enemy1')
    expect(t.battle.timeline.modifiers.has('enemy1', BEFOG)).toBe(true)
    t.stepUntil('enemy1', () => expect(t.battle.timeline.modifiers.has('enemy1', BEFOG)).toBe(true))
    expect(t.battle.timeline.modifiers.has('enemy1', BEFOG)).toBe(false)
  })

  it('during Fuyuan\'s own turn the advance is lost, not turned into a second turn', () => {
    const t = setup()
    t.use('skill')
    t.stepUntil(FUYUAN, () => t.ult())
    expect(t.gauge()).toBeCloseTo(10_000, 6)
  })

  it('without Fuyuan, advances nothing', () => {
    const t = setup()
    t.ult()
    expect(t.battle.isSummon(FUYUAN)).toBe(false)
  })

  it('E2 gives every character Break Effect for 3 of its turns, before the damage', () => {
    const t = setup({ eidolon: 2 })
    t.ult()
    expect(t.battle.timeline.modifiers.has('a', E2_BE)).toBe(true)
    const request = t.requests.findLast((r) => r.attacker.characterId === '1222')!
    expect(request.attacker.characterConditionals!.e2BeBuff).toBe(true)
    t.stepUntil('a')
    t.stepUntil('a')
    expect(t.battle.timeline.modifiers.has('a', E2_BE)).toBe(true)
    t.stepUntil('a', () => expect(t.battle.timeline.modifiers.has('a', E2_BE)).toBe(true))
    expect(t.battle.timeline.modifiers.has('a', E2_BE)).toBe(false)
  })

  it('has no Break Effect buff below E2', () => {
    const t = setup({ eidolon: 1 })
    t.ult()
    expect(t.battle.timeline.modifiers.has('a', E2_BE)).toBe(false)
  })
})

describe("B3 Ember's Echo", () => {
  it('attacks at once when an ally loses HP and a character is at 60% or less, without using a count, 2 of her turns apart', () => {
    const t = setup()
    t.use('skill')
    t.hurt('a', 3000) // 70%
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
    t.hurt('a', 1000) // 60%
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([FUYUAN])
    t.hurt('a', 100) // already queued
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([FUYUAN])
    const turn = t.stepUntil(FUYUAN)
    expect(turn.extra).toBe(true)
    expect(t.actions.at(-1)!.action).toBe('fuyuan_echo')
    expect(t.actions.at(-1)!.summon).toBe(FUYUAN)
    expect(t.read('fuyuan_count')).toBe(3)
    expect(t.battle.timeline.modifiers.has('ling', ECHO_CD)).toBe(true)
    t.battle.party.consumeHp('a', 7000)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
    t.stepUntil('ling')
    expect(t.read('echo_ready')).toBe(false)
    // Back at the start of her second turn.
    t.stepUntil('ling', () => expect(t.read('echo_ready')).toBe(true))
  })

  it('does nothing without Fuyuan', () => {
    const t = setup()
    t.hurt('a', 9000)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
  })

  it('does nothing with the trace locked', () => {
    const table = loadLevelTable('1222', 0)!
    const levels = { ...maxLevels(table, 0), majorTraces: [true, true, false] }
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.use('skill')
    t.hurt('a', 9000)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
  })
})

describe('eidolons', () => {
  it('E1 lowers DEF from the break until the bar refills', () => {
    const t = setup({ eidolon: 1 })
    t.battle.enemies.reduceToughness('enemy1', profile.toughness - 30)
    t.use('basic')
    expect(t.battle.enemies.isBroken('enemy1')).toBe(true)
    expect(t.battle.timeline.modifiers.get('enemy1', E1_DEF_DOWN)!.debuff).toBe(true)
    t.stepUntil('enemy1')
    expect(t.battle.timeline.modifiers.has('enemy1', E1_DEF_DOWN)).toBe(false)
  })

  it('has no DEF reduction at E0', () => {
    const t = setup()
    t.battle.enemies.reduceToughness('enemy1', profile.toughness - 30)
    t.use('basic')
    expect(t.battle.timeline.modifiers.has('enemy1', E1_DEF_DOWN)).toBe(false)
  })

  it('E4 heals the ally with the lowest current HP for 40% ATK with Outgoing Healing after Fuyuan acts', () => {
    const t = setup({ eidolon: 4 })
    t.use('skill')
    t.hurt('a', 9000)
    t.hurt('ling', 7000)
    t.healed.length = 0
    t.stepUntil(FUYUAN)
    const last = t.healed.at(-1)!
    expect(last.unit).toBe('a')
    expect(last.amount + last.overheal).toBeCloseTo(0.4 * ATK * 1.2, 6)
  })

  it('E6 adds 4 random hits of 50% and the RES switch only while Fuyuan is out', () => {
    const t = setup({ eidolon: 6 })
    const res = () => t.ling.instance.attackerState('enemy1').characterConditionals!.e6ResShred
    expect(res()).toBe(false)
    t.use('skill')
    expect(res()).toBe(true)
    const from = t.total('FUA')
    t.stepUntil(FUYUAN)
    expect(t.total('FUA') - from).toBeCloseTo(0.825 * 2 + 4 * 0.5, 9)
    // 30 (skill) + 30 (area) + 30 (random) + 4 x 15.
    expect(profile.toughness - t.battle.enemies.toughness('enemy1')).toBeCloseTo(Math.min(profile.toughness, 150), 6)
  })
})

describe('Technique, traces and levels', () => {
  it('Technique: Fuyuan is out at full gauge and every enemy is Befogged', () => {
    const t = setup({ techniques: true, enemyCount: 2 })
    expect(t.read('fuyuan_count')).toBe(3)
    expect(t.gauge()).toBeCloseTo(10_000, 6)
    expect(t.battle.timeline.modifiers.has('enemy2', BEFOG)).toBe(true)
  })

  it('a locked B1 and B2 switch off the conversion and the extra energy', () => {
    const table = loadLevelTable('1222', 0)!
    const levels = { ...maxLevels(table, 0), majorTraces: [false, false, true] }
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.use('basic')
    expect(t.battle.party.get('ling').energy).toBeCloseTo(20, 9)
    expect(t.ling.instance.attackerState('enemy1').characterConditionals!.beConversion).toBe(false)
  })

  it('lower levels scale damage and heals, and inject the Befog difference', () => {
    const table = loadLevelTable('1222', 0)!
    const max = maxLevels(table, 0)
    const levels = { ...max, abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } }
    const view = new LevelView(table, levels, 0)
    const t = setup({ levels: view })
    t.use('skill')
    t.hurt('a', 8000)
    t.healed.length = 0
    t.use('skill')
    const at = (i: number) => view.value('skill', '122202', i)
    expect(t.total('SKILL') / 2).toBeCloseTo(at(0), 9)
    expect(t.healed[0]!.amount + t.healed[0]!.overheal).toBeCloseTo((at(1) * ATK + at(2)) * 1.2, 6)
    t.ult()
    const befog = view.value('ult', '122203', 3) - 0.25
    expect(t.ling.instance.attackerState('enemy1').injectedBuffs).toEqual([
      expect.objectContaining({ stat: 'VULNERABILITY', damageType: 'BREAK', value: expect.closeTo(befog, 9) }),
    ])
  })
})

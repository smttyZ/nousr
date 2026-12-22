import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { TrailblazerDestruction, TrailblazerDestructionStelle, trailblazerDestructionScalings } from './trailblazerDestruction'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** 1,000 damage per 100%; ATK 2000, Outgoing Healing 10%. Every request is kept. */
const requests: DamageRequest[] = []
const kernel: DamageKernel = {
  actionDamage: (request) => {
    requests.push(request)
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, BREAK: [{ damage: 100 }] }, { ...ZERO_STATS, ATK: 2000, OHB: 0.1 })
  },
}

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  enemies?: number
  levels?: LevelView
  toughness?: number
  kit?: typeof TrailblazerDestruction
}

function setup(o: Options = {}) {
  const { eidolon = 0, enemies = 1, levels, toughness = 100_000, kit = TrailblazerDestruction, ...overrides } = o
  const member = (key: string): MemberSetup => ({
    key,
    kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 10_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: kit.characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
    ...(levels && { levels }),
  })
  const battle = new Battle({
    members: [member('tb')],
    policy: [],
    profile: { ...profile, toughness },
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    ...overrides,
  })
  const attacks: EngineEvents['attackResolved'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('healed', (h) => healed.push(h))
  const instance = battle.member('tb').instance
  const use = (name: string) => instance.actions[name]!.use()
  const stacks = () => instance.quantities!.talent_stacks!() as number
  const energy = () => battle.party.get('tb').energy
  const state = (enemy = 'enemy1') => instance.attackerState(enemy)
  const ult = () => {
    battle.party.setEnergy('tb', 120)
    use('ultimate')
  }
  const start = (techniques: boolean) => instance.onBattleStart!({ techniques })
  return { battle, attacks, dealt, healed, instance, use, stacks, energy, state, ult, start }
}

/** What the kernel is asked with at each hit that is dealt: enemy, Home Run switch, stacks, injected buffs. */
function seen(t: ReturnType<typeof setup>) {
  const list: Array<{ enemy: string, ability: string, ult: unknown, stacks: unknown, injected: unknown }> = []
  t.battle.timeline.bus.on('damageDealt', (d) => {
    if (d.ability === 'BREAK') return
    const s = t.state()
    list.push({ enemy: d.enemy, ability: d.ability, ult: s.characterConditionals!.enhancedUlt, stacks: s.characterConditionals!.talentStacks, injected: s.injectedBuffs })
  })
  return list
}
const cancel = expect.objectContaining({ stat: 'DMG_PERCENT', value: -0.25, abilityKind: 'SKILL' })
const others = (t: ReturnType<typeof setup>) => t.battle.enemies.ids.filter((id) => id !== t.battle.primary)

describe('Trailblazer (Destruction): values from the in-game text', () => {
  it('multiples by eidolon, and the two ids are one kit', () => {
    expect(trailblazerDestructionScalings(0)).toEqual({ basic: 1, skill: 1.25, ultSingle: 4.5, ultMain: 2.7, ultAdjacent: 1.62 })
    expect(trailblazerDestructionScalings(3).skill).toBe(1.375)
    expect(trailblazerDestructionScalings(5)).toEqual({ basic: 1.1, skill: 1.375, ultSingle: 4.8, ultMain: 2.88, ultAdjacent: 1.728 })
    expect([TrailblazerDestruction.characterId, TrailblazerDestructionStelle.characterId]).toEqual(['8001', '8002'])
    const t = setup({ kit: TrailblazerDestructionStelle })
    t.use('basic')
    expect(t.dealt[0]!.damage).toBeCloseTo(1000)
  })
})

describe('Trailblazer (Destruction): actions', () => {
  it('Basic: 1 SP, +20 energy, the primary target', () => {
    const t = setup({ enemies: 3 })
    t.use('basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy()).toBeCloseTo(20)
    expect(t.attacks[0]!.parts).toEqual([{ shape: 'single', target: t.battle.primary, scaling: 1, hit: 0, toughness: 30 }])
  })

  it('Skill: the target and then its neighbours, only the neighbours without B3', () => {
    const t = setup({ enemies: 3 })
    const s = seen(t)
    t.use('skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBeCloseTo(30)
    expect(s.map((x) => x.enemy)).toEqual([t.battle.primary, ...others(t)])
    expect(s[0]!.injected).toEqual([])
    expect(s[1]!.injected).toEqual([cancel])
    expect(s[2]!.injected).toEqual([cancel])
    expect(t.attacks.map((a) => a.parts.map((p) => [p.toughness, 'scaling' in p && p.scaling]))).toEqual([[[60, 1.25]], [[30, 1.25], [30, 1.25]]])
    expect(t.state().injectedBuffs).toEqual([])
  })

  it('Skill against a lone enemy is one attack', () => {
    const t = setup()
    t.use('skill')
    expect(t.attacks).toHaveLength(1)
  })

  it('Ultimate on a lone enemy: Farewell Hit, no B3, energy emptied then +5', () => {
    const t = setup()
    const s = seen(t)
    t.ult()
    expect(t.energy()).toBeCloseTo(5)
    expect(s.map((x) => x.ult)).toEqual([false])
    expect(t.attacks[0]!.parts).toEqual([{ shape: 'single', target: t.battle.primary, scaling: 4.5, hit: 0, toughness: 90 }])
  })

  it('Ultimate with more enemies: Home Run, B3 on the target only', () => {
    const t = setup({ enemies: 3 })
    const s = seen(t)
    t.ult()
    expect(s.map((x) => [x.enemy, x.ult])).toEqual([[t.battle.primary, true], ...others(t).map((id) => [id, false])])
    expect(t.dealt.map((d) => d.damage)).toEqual([2700, 1620, 1620].map((x) => expect.closeTo(x, 6)))
    expect(t.attacks.map((a) => a.parts.map((p) => p.toughness))).toEqual([[60], [60, 60]])
    expect(t.state().characterConditionals!.enhancedUlt).toBe(false)
  })

  it('Ultimate needs 120 energy', () => {
    const t = setup()
    t.battle.party.setEnergy('tb', 119)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('tb', 120)
    expect(t.instance.actions.ultimate!.canUse()).toBe(true)
  })
})

describe('Trailblazer (Destruction): Talent, traces, eidolons', () => {
  it("a break by the main hit gives a stack before the neighbours' hits; 2 at most", () => {
    const t = setup({ enemies: 3, toughness: 60 })
    const s = seen(t)
    t.use('skill')
    // The main hit breaks the primary (60); the neighbours take 30 and do not break.
    expect(s.map((x) => x.stacks)).toEqual([0, 1, 1])
    expect(t.stacks()).toBe(1)
    t.use('skill')
    expect(t.stacks()).toBe(2)
    t.use('skill')
    expect(t.stacks()).toBe(2)
  })

  it("a teammate's break gives nothing", () => {
    const t = setup()
    t.battle.timeline.bus.emit('weaknessBroken', { enemy: 'enemy1', attacker: 'other', element: 'Fire', at: 0, cycle: 1 })
    expect(t.stacks()).toBe(0)
  })

  it('B3 locked: the target gets none either', () => {
    const table = loadLevelTable('8001', 0)!
    const t = setup({ enemies: 3, levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, true, false] }, 0) })
    const s = seen(t)
    t.use('skill')
    t.ult()
    expect(s[0]!.injected).toEqual([cancel])
    expect(s.filter((x) => x.ability === 'ULT').map((x) => x.ult)).toEqual([false, false, false])
  })

  it('B1: 15 energy at start, not when locked; B2 locked cancels the DEF per stack', () => {
    const t = setup()
    t.start(false)
    expect(t.energy()).toBeCloseTo(15)
    expect(t.healed).toHaveLength(0)
    const table = loadLevelTable('8001', 0)!
    const locked = setup({ toughness: 60, levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [false, false, true] }, 0) })
    locked.start(false)
    expect(locked.energy()).toBeCloseTo(0)
    locked.use('skill')
    expect(locked.state().injectedBuffs).toEqual([expect.objectContaining({ stat: 'DEF_PERCENT', value: -0.1 })])
  })

  it('a lower Talent level injects the difference per stack; lower abilities scale down', () => {
    const table = loadLevelTable('8001', 0)!
    const max = maxLevels(table, 0)
    const levels = new LevelView(table, { ...max, abilities: { ...max.abilities, talent: 1, skill: 1, ult: 1 } }, 0)
    const t = setup({ toughness: 60, levels })
    t.use('skill')
    expect(t.attacks[0]!.parts[0]).toMatchObject({ scaling: expect.closeTo(0.625, 6) })
    expect(t.state().injectedBuffs).toEqual([expect.objectContaining({ stat: 'ATK_PERCENT', value: expect.closeTo(-0.1, 6) })])
    // A second stack from another break by the Trailblazer.
    t.battle.timeline.bus.emit('weaknessBroken', { enemy: 'enemy1', attacker: 'tb', element: 'Physical', at: 0, cycle: 1 })
    t.use('skill')
    // Two stacks x (10% - 20%).
    expect(t.state().injectedBuffs).toEqual([expect.objectContaining({ stat: 'ATK_PERCENT', value: expect.closeTo(-0.2, 6) })])
    t.ult()
    expect(t.attacks.at(-1)!.parts[0]).toMatchObject({ scaling: expect.closeTo(3, 6) })
  })

  it('E2: heals 5% of ATK (with Outgoing Healing) after attacking a Physical-weak enemy', () => {
    const t = setup({ eidolon: 2 })
    t.battle.party.consumeHp('tb', 5000)
    t.use('basic')
    expect(t.healed.map((h) => h.amount)).toEqual([expect.closeTo(110, 6)])
    for (const [eidolon, weaknesses] of [[1, 'all'], [2, ['Fire']]] as const) {
      const none = setup({ eidolon, weaknesses: weaknesses as BattleSetup['weaknesses'] })
      none.use('basic')
      none.use('skill')
      expect(none.healed).toHaveLength(0)
    }
    const after = setup({ eidolon: 2, enemies: 3 })
    after.use('skill')
    after.ult()
    expect(after.healed).toHaveLength(2)
  })

  it('Technique: every ally healed 15% of Max HP, with Outgoing Healing', () => {
    const t = setup()
    t.battle.party.consumeHp('tb', 5000)
    t.start(true)
    expect(t.healed).toEqual([expect.objectContaining({ unit: 'tb', amount: expect.closeTo(1650, 6) })])
  })
})

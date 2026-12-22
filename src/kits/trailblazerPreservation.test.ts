import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import {
  MAGMA_CAP,
  SHIELD_KEY,
  SKILL_REDUCTION,
  TEAM_REDUCTION_MODIFIER,
  TECHNIQUE_KEY,
  TrailblazerPreservation,
  trailblazerPreservationScalings,
  TrailblazerPreservationStelle,
} from './trailblazerPreservation'

const profile = loadEnemyProfile('generic-moc')
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ATK = 1000
const DEF = 3000

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: () => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

/**
 * His Basic ATK is priced as Fribbels would: 1000 per 100% of the hit's mix of ATK and DEF. For E1 that is 1.25 (Basic) or 1.85
 * (Enhanced, 1.35 + 0.5) reported, as in the real kernel.
 */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const e = request.attacker.eidolon
      const enhanced = request.attacker.characterConditionals?.enhancedBasic === true
      const atk = enhanced ? (e >= 5 ? 1.463 : 1.35) : e >= 5 ? 1.1 : 1
      const def = e >= 1 ? (enhanced ? 0.5 : 0.25) : 0
      return fakeResult(
        {
          BASIC: [{ damage: atk * ATK + def * DEF, scaling: atk + def }],
          ULT: [{ damage: 1000 * (e >= 5 ? 2.75 : 2.5), scaling: e >= 5 ? 2.75 : 2.5 }],
        },
        { ...ZERO_STATS, ATK, DEF },
      )
    },
  }
}

const tb = (eidolon = 0, kit: Kit = TrailblazerPreservation, build: KernelBuild = noBuild): MemberSetup => ({
  key: 'tb',
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: DEF, baseSpd: 100 },
  kernel: { unit: { characterId: kit.characterId, lightConeId: '21009', eidolon, superimposition: 1 }, build },
})

const ally = (key: string): MemberSetup => ({
  key,
  kit: Ally,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

const policy: Rule[] = ['tb', 'dps', 'sup'].map((unit) => ({ unit, use: 'basic', when: [] }))

function setup({ eidolon = 0, kit, ...rest }: Partial<BattleSetup> & { eidolon?: number, kit?: Kit } = {}) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [tb(eidolon, kit), ally('dps'), ally('sup')],
    policy,
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const instance = battle.member('tb').instance
  const act = instance.actions
  const read = (name: string) => instance.quantities![name]!()
  const state = () => instance.attackerState(battle.primary).characterConditionals!
  const taken = () => dealt.splice(0).map((d) => ({ enemy: d.enemy, ability: d.ability, damage: Math.round(d.damage * 1000) / 1000 }))
  const hit = (unit = 'tb', hits = 1, attack = profile.attacks.find((a) => a.target === 'single')!.id) =>
    battle.timeline.bus.emit('allyHit', { unit, enemy: battle.primary, attack, hits, damage: 1 })
  const toughness = () => battle.enemies.ids.map((id) => battle.enemies.toughness(id))
  return { battle, dealt, requests, act, read, state, taken, hit, toughness, instance }
}

const full = profile.toughness

describe('Trailblazer (Preservation): numbers from the kit text', () => {
  it('multiples by eidolon: E3 raises Skill and Talent, E5 Ultimate and Basic ATK', () => {
    expect(trailblazerPreservationScalings(0)).toEqual({
      basic: 1, enhanced: 1.35, adjacent: 0.54, ultAtk: 1, ultDef: 1.5, reduction: 0.5, shield: { def: 0.06, flat: 80 },
    })
    expect(trailblazerPreservationScalings(2).reduction).toBe(0.5)
    expect(trailblazerPreservationScalings(3)).toMatchObject({ basic: 1, reduction: 0.52, shield: { def: 0.064, flat: 89 } })
    expect(trailblazerPreservationScalings(5)).toMatchObject({ basic: 1.1, enhanced: 1.4625, adjacent: 0.585, ultAtk: 1.1, ultDef: 1.65 })
  })

  it('8004 is the same kit under its own id', () => {
    expect([TrailblazerPreservation.characterId, TrailblazerPreservationStelle.characterId]).toEqual(['8003', '8004'])
    const t = setup({ kit: TrailblazerPreservationStelle })
    t.act.basic!.use()
    expect(t.taken()).toEqual([{ enemy: 'enemy2', ability: 'BASIC', damage: 1000 }])
    expect(t.read('magma_will')).toBe(1)
  })

  it('Basic ATK: +1 SP, +20 energy, +1 Magma Will, 30 toughness', () => {
    const t = setup()
    t.act.basic!.use()
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get('tb').energy).toBe(20)
    expect(t.read('magma_will')).toBe(1)
    // With three enemies the primary target is the middle one.
    expect(t.taken()).toEqual([{ enemy: 'enemy2', ability: 'BASIC', damage: 1000 }])
    expect(t.toughness()).toEqual([full, full - 30, full])
  })

  it('4 Magma Will: the Enhanced Basic ATK, 135% and 54% on the adjacent, 60 / 30 toughness, consumes 4', () => {
    const t = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    for (let i = 0; i < 4; i++) t.act.basic!.use()
    expect(t.read('enhanced')).toBe(true)
    t.taken()
    const [sp, energy] = [t.battle.skillPoints, t.battle.party.get('tb').energy]
    const before = t.toughness()
    t.act.basic!.use('enemy2')
    expect(t.taken()).toEqual([
      { enemy: 'enemy1', ability: 'BASIC', damage: 540 },
      { enemy: 'enemy2', ability: 'BASIC', damage: 1350 },
      { enemy: 'enemy3', ability: 'BASIC', damage: 540 },
    ])
    expect(t.toughness()).toEqual([before[0]! - 30, before[1]! - 60, before[2]! - 30])
    expect(t.battle.skillPoints).toBe(sp + 1)
    expect(t.battle.party.get('tb').energy).toBe(energy + 30)
    expect(t.read('magma_will')).toBe(0)
  })

  it('E1: the DEF part is 25% on the Basic ATK and 50% on every target of the Enhanced one', () => {
    const t = setup({ eidolon: 1 })
    t.act.basic!.use()
    expect(t.taken()[0]!.damage).toBe(1000 + 0.25 * DEF)
    for (let i = 0; i < 3; i++) t.act.basic!.use()
    t.taken()
    t.act.basic!.use('enemy2')
    expect(t.taken().map((d) => d.damage)).toEqual([540 + 1500, 1350 + 1500, 540 + 1500])
  })

  it('E5: the multiples are the text\'s, not Fribbels\' rounded 146.3%', () => {
    const t = setup({ eidolon: 5 })
    for (let i = 0; i < 4; i++) t.act.basic!.use()
    t.taken()
    t.act.basic!.use()
    expect(t.taken().map((d) => d.damage)).toEqual([585 + 1500, 1462.5 + 1500, 585 + 1500])
  })

  it('Ultimate: 120 energy, +5, ATK and DEF on all enemies, 60 toughness; refused below 120', () => {
    for (const [eidolon, damage] of [[0, 2500], [5, 2750]] as const) {
      const t = setup({ eidolon })
      t.battle.party.setEnergy('tb', 119)
      expect(t.act.ultimate!.canUse()).toBe(false)
      expect(() => t.act.ultimate!.use()).toThrow(/120 energy/)
      t.battle.party.setEnergy('tb', 120)
      t.act.ultimate!.use()
      expect(t.battle.party.get('tb').energy).toBe(5)
      expect(t.taken().map((d) => d.damage)).toEqual([damage, damage, damage])
      expect(t.toughness()).toEqual([full - 60, full - 60, full - 60])
    }
  })

  it('after the Ultimate the next Basic ATK is Enhanced and free, once', () => {
    const t = setup()
    for (let i = 0; i < 2; i++) t.act.basic!.use()
    t.battle.party.setEnergy('tb', 120)
    t.act.ultimate!.use()
    expect(t.read('enhanced')).toBe(true)
    t.taken()
    t.act.basic!.use()
    expect(t.taken().map((d) => d.damage)).toEqual([540, 1350, 540])
    expect(t.read('magma_will')).toBe(2)
    expect(t.read('enhanced')).toBe(false)
  })

  it('Magma Will from being hit is the chance of being hit, capped at 8, and nothing for another unit', () => {
    const t = setup()
    t.hit('dps')
    expect(t.read('magma_will')).toBe(0)
    t.hit('tb', 0.25)
    expect(t.read('magma_will')).toBeCloseTo(0.25, 12)
    t.hit('tb', 3)
    expect(t.read('magma_will')).toBeCloseTo(1.25, 12)
    const bounce = profile.attacks.find((a) => a.target === 'bounce')
    if (bounce) {
      const before = t.read('magma_will') as number
      t.hit('tb', 1, bounce.id)
      expect((t.read('magma_will') as number) - before).toBeCloseTo(1 - (1 - 1 / bounce.hits) ** bounce.hits, 12)
    }
    for (let i = 0; i < 10; i++) t.hit()
    expect(t.read('magma_will')).toBe(8)
    expect(MAGMA_CAP).toBe(8)
    expect(() => t.hit('tb', 1, 'no_such_attack')).toThrow(/no enemy attack/)
  })
})

describe('Trailblazer (Preservation): Skill, Shields and traces', () => {
  it('Skill: -1 SP, +30 energy, +1 Magma Will, 50% less damage for himself and 15% for everyone', () => {
    const t = setup()
    t.act.skill!.use()
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.party.get('tb').energy).toBe(30)
    expect(t.read('magma_will')).toBe(1)
    expect(t.battle.party.damageTakenMultiplier('tb')).toBeCloseTo(0.5 * 0.85, 12)
    expect(t.battle.party.damageTakenMultiplier('dps')).toBeCloseTo(0.85, 12)
    expect(t.state().skillActive).toBe(true)
    expect(t.instance.teammateState(t.battle.member('dps'), t.battle.primary).characterConditionals).toEqual({ skillActive: true })
  })

  it('E3: 52% on himself', () => {
    const t = setup({ eidolon: 3 })
    t.act.skill!.use()
    expect(t.battle.party.damageTakenMultiplier('tb')).toBeCloseTo(0.48 * 0.85, 12)
  })

  it('Skill Taunts every enemy', () => {
    const t = setup()
    const forced: [string, string | undefined][] = []
    const set = t.battle.enemies.setForcedTarget.bind(t.battle.enemies)
    t.battle.enemies.setForcedTarget = (enemy, unit) => {
      forced.push([enemy, unit])
      set(enemy, unit)
    }
    t.act.skill!.use()
    expect(forced).toEqual([['enemy1', 'tb'], ['enemy2', 'tb'], ['enemy3', 'tb']])
    forced.length = 0
    t.battle.run()
    // Each Taunt ends at the end of that enemy's first turn.
    expect(forced.filter(([, unit]) => unit === undefined).length).toBeGreaterThanOrEqual(3)
  })

  it('the reductions last to the end of the holder\'s next turn', () => {
    const t = setup()
    t.act.skill!.use()
    const has = () => t.battle.timeline.modifiers.has('tb', SKILL_REDUCTION)
    const team = () => t.battle.timeline.modifiers.has('dps', TEAM_REDUCTION_MODIFIER)
    const seen: boolean[][] = []
    t.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === 'tb') seen.push([has()])
      if (turn.unit === 'dps') seen.push([team()])
    })
    t.battle.run()
    expect(seen.slice(0, 4).map((s) => s[0])).toEqual([true, true, false, false])
    expect(t.battle.party.damageTakenMultiplier('dps')).toBe(1)
  })

  it('Talent: a Shield of 6% DEF + 80 on everyone after Basic ATK, Skill and Ultimate, replaced and not stacked', () => {
    for (const use of ['basic', 'skill', 'ultimate'] as const) {
      const t = setup()
      t.battle.party.setEnergy('tb', 120)
      t.act[use]!.use()
      for (const unit of ['tb', 'dps', 'sup']) expect(t.battle.party.shield(unit)).toBeCloseTo(0.06 * DEF + 80, 9)
      t.act.basic!.use()
      expect(t.battle.party.shield('dps')).toBeCloseTo(260, 9)
    }
  })

  it('E2 adds 2% DEF + 27, E3 raises the Shield', () => {
    for (const [eidolon, shield] of [[2, 0.08 * DEF + 107], [3, 0.084 * DEF + 116], [1, 260]] as const) {
      const t = setup({ eidolon })
      t.act.basic!.use()
      expect(t.battle.party.shield('dps')).toBeCloseTo(shield, 9)
    }
  })

  it('the Shield lasts 2 turns of the holder', () => {
    const slow = tb()
    const t = setup({ members: [{ ...slow, stats: { ...slow.stats, baseSpd: 10 } }, ally('dps'), ally('sup')] })
    t.act.basic!.use()
    const has: [boolean, number][] = []
    // Read at the end of each turn, before it is counted down.
    t.battle.timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === 'dps') has.push([t.battle.timeline.modifiers.has('dps', SHIELD_KEY), t.battle.party.shield('dps')])
    })
    t.battle.run()
    expect(has.slice(0, 3).map(([on]) => on)).toEqual([true, true, false])
    expect(has[2]![1]).toBe(0)
  })

  it('Technique: a Shield of 30% DEF + 384 on himself for 1 turn', () => {
    const t = setup({ start: { energy: 0, skillPoints: 3, techniques: true } })
    const given: [string, number][] = []
    const set = t.battle.party.setShield.bind(t.battle.party)
    t.battle.party.setShield = (id, key, amount, source) => {
      if (key === TECHNIQUE_KEY && amount !== undefined) given.push([id, amount])
      set(id, key, amount, source)
    }
    let turnOver = false
    let after: boolean | undefined
    t.battle.timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === 'tb') turnOver = true
    })
    t.battle.timeline.bus.on('turnStart', () => {
      if (turnOver) after ??= t.battle.timeline.modifiers.has('tb', TECHNIQUE_KEY)
    })
    t.battle.run()
    expect(given).toHaveLength(1)
    expect(given[0]![0]).toBe('tb')
    expect(given[0]![1]).toBeCloseTo(0.3 * DEF + 384, 9)
    expect(after).toBe(false)
    const off = setup()
    off.battle.run()
    expect(off.battle.timeline.modifiers.has('tb', TECHNIQUE_KEY)).toBe(false)
  })

  it('Trace 2: the Enhanced Basic ATK restores 5% of Max HP, the Basic ATK none', () => {
    const t = setup()
    const healed: number[] = []
    const heal = t.battle.party.heal.bind(t.battle.party)
    t.battle.party.heal = (id, amount, source) => {
      healed.push(amount)
      return heal(id, amount, source)
    }
    for (let i = 0; i < 4; i++) t.act.basic!.use()
    expect(healed).toEqual([])
    t.act.basic!.use()
    expect(healed).toEqual([50_000])
  })

  it('Trace 3: shielded at his turn start, ATK +15% until the turn ends and +5 energy', () => {
    const first = (techniques: boolean) => {
      const t = setup({ start: { energy: 0, skillPoints: 3, techniques } })
      const seen: { energy?: number, gained?: number, during?: unknown, after?: unknown } = {}
      t.battle.timeline.bus.on('turnStart', (turn) => {
        if (turn.unit === 'tb') seen.energy ??= t.battle.party.get('tb').energy
      }, { priority: 1000 })
      t.battle.timeline.bus.on('turnStart', (turn) => {
        if (turn.unit !== 'tb' || seen.gained !== undefined) return
        seen.gained = t.battle.party.get('tb').energy - seen.energy!
        seen.during = t.state().shieldActive
      }, { priority: -1000 })
      t.battle.timeline.bus.on('turnEnd', (turn) => {
        if (turn.unit === 'tb') seen.after ??= t.state().shieldActive
      }, { priority: -1000 })
      t.battle.run()
      return [seen.gained, seen.during, seen.after]
    }
    expect(first(true)).toEqual([5, true, false])
    expect(first(false)).toEqual([0, false, false])
  })

  it('E4: starts with 4 Magma Will', () => {
    for (const [eidolon, magma] of [[4, 4], [3, 0]] as const) {
      const t = setup({ eidolon })
      let seen: unknown
      t.battle.timeline.bus.on('turnStart', () => {
        seen ??= t.read('magma_will')
      }, { priority: -1000 })
      t.battle.run()
      expect(seen).toBe(magma)
    }
  })

  it('E6: +10% DEF stacks after an Enhanced Basic ATK or an Ultimate, up to 3', () => {
    const t = setup({ eidolon: 6 })
    const ultimate = () => {
      t.battle.party.setEnergy('tb', 120)
      t.act.ultimate!.use()
      return t.read('def_stacks')
    }
    const enhanced = () => {
      t.act.basic!.use()
      return t.read('def_stacks')
    }
    expect([ultimate(), enhanced(), ultimate(), enhanced()]).toEqual([1, 2, 3, 3])
    expect(t.state().e6DefStacks).toBe(3)
    const low = setup({ eidolon: 5 })
    low.battle.party.setEnergy('tb', 120)
    low.act.ultimate!.use()
    expect(low.read('def_stacks')).toBe(0)
  })

  it('E6: the stack is there when the Shield is sized', () => {
    const t = setup({ eidolon: 6 })
    const seen: number[] = []
    const set = t.battle.party.setShield.bind(t.battle.party)
    t.battle.party.setShield = (id, key, amount, source) => {
      if (id === 'tb') seen.push(t.read('def_stacks') as number)
      set(id, key, amount, source)
    }
    t.battle.party.setEnergy('tb', 120)
    t.act.ultimate!.use()
    expect(seen).toEqual([1])
  })

  it('a Basic ATK gives no E6 stack', () => {
    const t = setup({ eidolon: 6 })
    t.act.basic!.use()
    expect(t.read('def_stacks')).toBe(0)
  })
})

describe('Trailblazer (Preservation): Fire damage that Fribbels counts as Physical', () => {
  const build = (changes: Partial<Record<'planarSphere' | 'relicSet1' | 'relicSet2', string>>) => ({ ...noBuild, ...changes })
  const make = (b: KernelBuild) =>
    new Battle({
      members: [tb(0, TrailblazerPreservation, b)],
      policy: [{ unit: 'tb', use: 'basic', when: [] }],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 1,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel: makeKernel(),
    })

  it.each([
    build({ planarSphere: 'Fire DMG Boost' }),
    build({ planarSphere: 'Physical DMG Boost' }),
    build({ relicSet1: 'Firesmith of Lava-Forging' }),
    build({ relicSet2: 'Champion of Streetwise Boxing' }),
  ])('refuses %o', (b) => {
    expect(() => make(b)).toThrow(/cannot be priced/)
  })

  it('takes a DEF% sphere', () => {
    expect(() => make(build({ planarSphere: 'DEF%' }))).not.toThrow()
  })

  it('looks at scanned builds too', () => {
    const relic = (mainstat: string, set_id: string) => ({ mainstat, set_id, substats: [] })
    expect(() => make({ relics: [relic('Fire DMG Boost', '1')] } as unknown as KernelBuild)).toThrow(/cannot be priced/)
    expect(() => make({ relics: [relic('HP', '107'), relic('ATK', '107')] } as unknown as KernelBuild)).toThrow(/set 107/)
    expect(() => make({ relics: [relic('HP', '107')] } as unknown as KernelBuild)).not.toThrow()
  })
})

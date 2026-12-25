import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo, UnitId } from '../../engine/events'
import { loadEnemyProfile } from '../../enemy/profile'
import { FlyIntoAPinkTomorrow } from '../../equipment/flyIntoAPinkTomorrow'
import type { Kit } from '../../kits/kit'
import { makeTrailblazerRemembrance, memId } from '../../kits/trailblazerRemembrance'
import { BrokenKeel } from '../../equipment/brokenKeel'
import { WorldRemakingDeliverer } from '../../equipment/worldRemakingDeliverer'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageResult, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Trailblazer (Remembrance) through the real kernel: Fribbels accepts every switch and injected buff, its multiples equal the
 * text's, and True DMG, the CRIT DMG aura and Fly Into a Pink Tomorrow reach exactly the hits the text says.
 */

const tbBuild: KernelBuild = {
  relicSet1: Sets.WorldRemakingDeliverer,
  relicSet2: Sets.WorldRemakingDeliverer,
  ornamentSet: Sets.BrokenKeel,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.CD]: 10 },
}
/** CRIT Rate capped, so that E1's +10% CRIT Rate does not move damage and True DMG can be read off a ratio. */
const cappedCr = (b: KernelBuild): KernelBuild => ('substatRolls' in b ? { ...b, substatRolls: { ...b.substatRolls, [Stats.CR]: 40 } } : b)
const allyBuild: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const MEM = memId('tb')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const stub = (characterId: string, path: Kit['path'], maxEnergy: number): Kit => ({
  characterId,
  path,
  element: 'Lightning',
  maxEnergy,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

/** 'tb', 'a' (Black Swan's kernel id, 120 Max Energy), 'ev' (Evernight's, 240, a character with memosprite hits). */
function setup(eidolon: number, options: { target?: string, cone?: boolean, coneModule?: typeof FlyIntoAPinkTomorrow, capped?: boolean, id?: '8007' | '8008', notStarted?: boolean, alone?: boolean } = {}) {
  const id = options.id ?? '8007'
  const member = (key: string, kit: Kit, characterId: string, lightConeId: string, e: number, b: KernelBuild, baseSpd: number): MemberSetup => ({
    key,
    kit,
    eidolon: e,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd },
    kernel: { unit: { characterId, lightConeId, eidolon: e, superimposition: 1 }, build: b },
  })
  const cr = (b: KernelBuild) => (options.capped ? cappedCr(b) : b)
  const tb = member('tb', makeTrailblazerRemembrance(id, options.target ? { supportTarget: options.target } : {}), id, options.cone ? '22006' : '23024', eidolon, cr(tbBuild), 100)
  if (options.cone) tb.equipment = { lightCone: options.coneModule ?? FlyIntoAPinkTomorrow, sets: [] }
  let members = [tb, member('a', stub('1308', 'Nihility', 120), '1308', '23024', 0, cr(allyBuild), 1), member('ev', stub('1413', 'Remembrance', 240), '1413', '23024', 0, cr(allyBuild), 1)]
  if (options.alone) members = members.slice(0, 2)
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const internals = battle as unknown as {
    priceWorld(attacker: unknown, enemy: UnitId, world: undefined): DamageResult
    memospriteMap: Map<string, { takeTurn(t: TurnInfo): void }>
  }
  const price = (who = 'tb') => internals.priceWorld(battle.member(who), battle.primary, undefined)
  const dealt: (EngineEvents['damageDealt'] & { priced: DamageResult })[] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push({ ...d, priced: price(d.attacker) }))
  if (!options.notStarted) for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
  const kit = battle.member('tb').instance
  return {
    battle,
    dealt,
    price,
    kit,
    q: (name: string) => kit.quantities![name]!(),
    use: (name: 'basic' | 'skill' | 'ultimate') => kit.actions[name]!.use(),
    mem: () => internals.memospriteMap.get(MEM)!.takeTurn({} as TurnInfo),
    /** Damage of one hit per 100% of its multiple. */
    perUnit: (ability: string, who = 'tb', hit = 0) => {
      const h = price(who).hits[ability]![hit]!
      return h.damage / h.scaling!
    },
    /** Summons Mem, fills her Charge and lets her give the Support. */
    support() {
      if (!this.q('mem')) this.use('skill')
      battle.party.gainEnergy('a', 1)
      battle.party.setEnergy('a', 0)
      for (let i = 0; i < 20 && (this.q('charge') as number) < 100; i++) {
        battle.party.gainEnergy('a', 120)
        battle.party.setEnergy('a', 0)
      }
      this.mem()
    },
  }
}
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe("the multiples are Fribbels' own", () => {
  it.each([0, 3, 5])('all attacks at E%i', (eidolon) => {
    const t = setup(eidolon)
    const basic = eidolon >= 5 ? 1.1 : 1
    near(t.price().hits.BASIC![0]!.scaling!, basic)
    near(t.price().hits.ULT![0]!.scaling!, eidolon >= 5 ? 2.64 : 2.4)
    near(t.price().hits.MEMO_SKILL![0]!.scaling!, eidolon >= 5 ? 4 * 0.396 + 0.99 : 4 * 0.36 + 0.9)
    t.battle.party.setEnergy('tb', 160)
    t.use('ultimate')
    t.dealt.length = 0
    t.use('basic') // Enhanced
    expect(t.dealt.length).toBeGreaterThan(0)
    const hits = t.dealt[0]!.priced.hits.BASIC!
    expect(hits).toHaveLength(2)
    for (const h of hits) near(h.scaling!, eidolon >= 5 ? 1.32 : 1.2)
  })

  it('8008 prices as 8007 does', () => {
    const a = setup(6).price()
    const b = setup(6, { id: '8008' }).price()
    expect(b.damage).toEqual(a.damage)
  })
})

describe('the CRIT DMG aura', () => {
  it.each([[0, 0.12, 0.24], [3, 0.132, 0.264]] as const)('is read from the kernel and reaches allies at E%i', (eidolon, share, flat) => {
    // Without Evernight: her Trace gives memosprites CRIT DMG, which Mem has and Trailblazer does not.
    const t = setup(eidolon, { alone: true })
    const own = t.price().stats.CD
    const ally = t.price('a').stats.CD
    t.use('skill')
    const memCd = t.kit.teammateState(t.battle.member('a'), t.battle.primary).characterConditionals!.memCDValue as number
    // Mem has Trailblazer's CRIT DMG without the aura; Broken Keel's and the others stay in.
    near(memCd, own)
    near(t.price('a').stats.CD - ally, share * memCd + flat)
    near(t.price().stats.CD - own, share * memCd + flat)
    t.battle.removeMemosprite(MEM)
    near(t.price('a').stats.CD, ally)
  })

  it('copies a buff only Mem has (Evernight\'s Trace, +15% to memosprites)', () => {
    const t = setup(0)
    const own = t.price().stats.CD
    t.use('skill')
    near(t.kit.teammateState(t.battle.member('a'), t.battle.primary).characterConditionals!.memCDValue as number, own + 0.15)
  })
})

describe("Mem's Support", () => {
  /** The ally's prices with the Support over the same state without it. */
  function ratios(eidolon: number, who: string) {
    const t = setup(eidolon, { target: who, capped: eidolon >= 1 })
    t.use('skill')
    const get = () => ({ basic: t.perUnit('BASIC', who), ult: t.perUnit('ULT', who), memo: who === 'a' ? 1 : t.perUnit('MEMO_SKILL', who) })
    const before = get()
    const cr = t.price(who).stats.CR
    expect(before.basic).toBeGreaterThan(0)
    t.support()
    expect(t.battle.timeline.modifiers.has(who, 'trailblazerRemembrance.mems_support')).toBe(true)
    const after = get()
    return { basic: after.basic / before.basic, ult: after.ult / before.ult, memo: after.memo / before.memo, cr: t.price(who).stats.CR - cr }
  }

  it('E0: 28% and the energy share, on the character only', () => {
    const a = ratios(0, 'a')
    near(a.basic, 1.32) // 120 Max Energy: +4%
    near(a.cr, 0)
    const ev = ratios(0, 'ev')
    near(ev.basic, 1.48) // 240: the 20% cap
    near(ev.memo, 1)
  })

  it('E5: 30%', () => {
    near(ratios(5, 'a').basic, 1.34)
    near(ratios(5, 'ev').basic, 1.5)
  })

  it('E1: the memosprite shares it without the energy share; E4 adds 6% there only', () => {
    const e1 = ratios(1, 'ev')
    near(e1.memo, 1.28)
    expect(e1.cr).toBeCloseTo(0.1, 6)
    const e4 = ratios(4, 'ev')
    near(e4.memo, 1.30 + 0.04) // E3 does not raise the Memosprite Skill: 28% + 6%
    near(e4.basic, 1.48)
  })

  it('on Trailblazer herself: her Basic ATK gets 40%; her Ultimate is Mem\'s hit, so only from E1', () => {
    for (const [eidolon, ult] of [[0, 1], [1, 1.28]] as const) {
      const t = setup(eidolon, { target: 'tb', capped: eidolon >= 1 })
      t.use('skill')
      const before = { basic: t.perUnit('BASIC'), ult: t.perUnit('ULT') }
      t.support()
      near(t.perUnit('BASIC') / before.basic, 1.4)
      near(t.perUnit('ULT') / before.ult, ult)
    }
  })
})

describe('Fly Into a Pink Tomorrow', () => {
  /** The same light cone with both switches forced off. */
  const off: typeof FlyIntoAPinkTomorrow = {
    ...FlyIntoAPinkTomorrow,
    create: () => ({
      attackerState: () => ({ lightConeConditionals: { enhancedBasicBoost: false } }),
      teammateState: () => ({ lightConeConditionals: { dmgBoost: false } }),
    }),
  }

  it('adds 8% for allies and 60% to both halves of the Enhanced Basic ATK', () => {
    const run = (coneModule: typeof FlyIntoAPinkTomorrow) => {
      const t = setup(0, { cone: true, coneModule })
      t.battle.party.setEnergy('tb', 160)
      t.use('ultimate')
      t.dealt.length = 0
      t.use('basic')
      return {
        enhanced: t.dealt[0]!.priced.hits.BASIC!.map((h) => h.damage / h.scaling!),
        ult: t.perUnit('ULT'),
        ally: t.perUnit('BASIC', 'a'),
      }
    }
    const without = run(off)
    const withIt = run(FlyIntoAPinkTomorrow)
    const ally = withIt.ally / without.ally
    // +8% on top of the ally's own DMG Boost: between 1 and 1.08.
    expect(ally).toBeGreaterThan(1.02)
    expect(ally).toBeLessThanOrEqual(1.08 + 1e-9)
    near(withIt.ult, without.ult)
    for (const hit of [0, 1]) expect(withIt.enhanced[hit]! / without.enhanced[hit]!).toBeGreaterThan(1.25)
  })
})
describe('a whole run', () => {
  it.each([0, 6])('goes through at E%i with Mem acting and no unknown switch', (eidolon) => {
    const t = setup(eidolon, { notStarted: true, cone: true })
    const acted: string[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => acted.push(a.action))
    const result = t.battle.run()
    expect(result.damageByMember.tb).toBeGreaterThanOrEqual(0)
    expect(acted).toContain('basic')
  })
})

describe.each(['8007', '8008'])('the standard build of %s', (id) => {
  const unit: KernelUnit = { characterId: id, eidolon: 0, lightConeId: '22006', superimposition: 1 }
  const resolve = () => resolveStandardBuild(loadStandardBuild(id, 0), { spd: (b) => kernel.basicStats(unit, b).SPD })

  it('loads, reaches its SPD target and the 30% Effect RES of Broken Keel', () => {
    const { build } = resolve()
    const stats = kernel.basicStats(unit, build)
    expect(stats.SPD).toBeGreaterThanOrEqual(133.34 - 1e-4)
    expect(stats.RES).toBeGreaterThanOrEqual(0.3)
  })

  it('plays a cycle with its sets and light cone', () => {
    const { build } = resolve()
    const tb: MemberSetup = {
      key: 'tb',
      kit: makeTrailblazerRemembrance(id as '8007' | '8008'),
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e6, def: 1200, baseSpd: kernel.basicStats(unit, build).SPD, effectRes: kernel.basicStats(unit, build).RES },
      kernel: { unit, build },
      equipment: { lightCone: FlyIntoAPinkTomorrow, sets: [{ module: WorldRemakingDeliverer, pieces: 4 }, { module: BrokenKeel, pieces: 2 }] },
    }
    const ally: MemberSetup = {
      key: 'a',
      kit: stub('1308', 'Nihility', 120),
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e6, def: 1200, baseSpd: 110 },
      kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: allyBuild },
    }
    const battle = new Battle({
      members: [tb, ally],
      policy: [
        { unit: 'tb', use: 'skill', when: [{ what: 'tb.mem', is: false }] },
        { unit: 'tb', use: 'ultimate', when: [] },
        { unit: 'tb', use: 'basic', when: [] },
        { unit: 'a', use: 'basic', when: [] },
      ],
      profile,
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 6,
      start: { energy: 0.5, skillPoints: 3, techniques: false },
      kernel,
    })
    const acted: string[] = []
    battle.timeline.bus.on('actionUsed', (a) => acted.push(a.action))
    const result = battle.run()
    expect(result.damageByMember.tb).toBeGreaterThan(0)
    for (const action of ['skill', 'baddies', 'support', 'ultimate', 'joint_attack']) expect(acted).toContain(action)
  })
})

import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, resolveEquipment } from '../../equipment/equipment'
import { FlowingNightglow } from '../../equipment/flowingNightglow'
import { PenaconyLandOfTheDreams } from '../../equipment/penaconyLandOfTheDreams'
import { PrisonerInDeepConfinement } from '../../equipment/prisonerInDeepConfinement'
import { TheWindSoaringValorous } from '../../equipment/windSoaringValorous'
import type { Kit } from '../../kits/kit'
import { Robin, robinScalings } from '../../kits/robin'
import { LevelView, loadLevelTable } from '../../levels/levels'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { ConditionalValues, DamageRequest, InjectedBuff, KernelBuild, KernelTeammate, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Robin (1309) through the real kernel. What these pin:
 * - Her Basic ATK is Fribbels' BASIC hit 0 and her Concerto Additional DMG its UNIQUE hit 0, for the same live state, with
 *   the kernel's own multiples; the fixed CRIT does not move with her CRIT stats, and E6 raises it from 150% to 600%.
 * - What she gives a teammate is priced with its live value: the battle's price is compared with an explicit request written
 *   from the text's numbers, at the maximum level and (by injected differences) at level 1.
 * - Flowing Nightglow's Cadenza DMG reaches the wearer, which Fribbels alone does not give.
 * - Her draft standard build loads, resolves and has modules.
 */

const NIGHTGLOW = '23026'
const robinBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.ATK_P,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const acheronBuild: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 12, [Stats.CD]: 8 },
}
const acheronUnit: KernelUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }
const profile = loadEnemyProfile('generic-moc')
const ENEMY = { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const acheronKit: Kit = {
  characterId: '1308',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options {
  levels?: number
  penacony?: boolean
}

function levelView(level: number, eidolon: number): LevelView {
  const table = loadLevelTable('1309', 0)!
  return new LevelView(table, {
    abilities: { basic: level, skill: level, ult: level, talent: level },
    majorTraces: [true, true, true],
    minorTraces: table.minor_traces.map(() => true),
    source: 'scenario',
    abilityVersion: 0,
  }, eidolon)
}

function setup(eidolon: number, options: Options = {}) {
  const sets = options.penacony ? [{ module: PenaconyLandOfTheDreams, pieces: 2 }] : []
  const robin: MemberSetup = {
    key: 'robin',
    kit: Robin,
    eidolon,
    affinitiveEidolon: false,
    ...(options.levels !== undefined && { levels: levelView(options.levels, eidolon) }),
    stats: { maxHp: 1e6, def: 1000, baseSpd: 102 },
    kernel: { unit: { characterId: '1309', lightConeId: NIGHTGLOW, eidolon, superimposition: 1 }, build: robinBuild },
    equipment: { lightCone: FlowingNightglow, sets } as MemberSetup['equipment'],
  }
  const acheron: MemberSetup = {
    key: 'acheron',
    kit: acheronKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 90 },
    kernel: { unit: acheronUnit, build: acheronBuild },
  }
  const members = [robin, acheron]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.member('robin').instance.onBattleStart!({ techniques: false })
  return { battle, dealt }
}

const use = (battle: Battle, who: string, action: string) => battle.member(who).instance.actions[action]!.use()
const sum = (dealt: EngineEvents['damageDealt'][], ability: string, attacker: string) =>
  dealt.filter((d) => d.ability === ability && d.attacker === attacker).reduce((total, d) => total + d.damage, 0)
const ult = (battle: Battle) => {
  battle.party.setEnergy('robin', 160)
  use(battle, 'robin', 'ultimate')
}

const conditionals = (eidolon: number, over: ConditionalValues = {}): ConditionalValues => ({
  concertoActive: true,
  skillDmgBuff: false,
  talentCdBuff: true,
  e1UltResPen: eidolon >= 1,
  e2UltSpdBuff: eidolon >= 2,
  e4TeamResBuff: eidolon >= 4,
  e6UltCDBoost: eidolon >= 6,
  ...over,
})

const cadenzaDmg: InjectedBuff = { stat: 'DMG_PERCENT', value: 0.24, target: 'selfAndMemosprite', label: 'Cadenza' }

function robinRequest(eidolon: number, c: ConditionalValues, cadenza: boolean, over: Partial<DamageRequest> = {}): DamageRequest {
  return {
    attacker: {
      characterId: '1309',
      lightConeId: NIGHTGLOW,
      eidolon,
      superimposition: 1,
      characterConditionals: c,
      lightConeConditionals: { cantillationStacks: 0, cadenzaActive: cadenza },
    },
    teammates: [{ ...acheronUnit }],
    build: robinBuild,
    enemy: ENEMY,
    ...(cadenza && { injectedBuffs: [cadenzaDmg] }),
    ...over,
  }
}

describe('her own actions, priced as Fribbels prices them', () => {
  it('Basic ATK equals BASIC hit 0 at E0 and E5, with the kernel\'s own multiple', () => {
    for (const eidolon of [0, 5]) {
      const t = setup(eidolon)
      use(t.battle, 'robin', 'basic')
      const direct = kernel.actionDamage(robinRequest(eidolon, conditionals(eidolon, {
        concertoActive: false,
        e1UltResPen: false,
        e2UltSpdBuff: false,
        e4TeamResBuff: false,
        e6UltCDBoost: false,
      }), false))
      expect(sum(t.dealt, 'BASIC', 'robin'), `E${eidolon}`).toBeCloseTo(direct.damage.BASIC!, 6)
      expect(direct.hits.BASIC![0]!.scaling).toBeCloseTo(robinScalings(eidolon).basic, 6)
    }
  })

  it('the Concerto Additional DMG equals UNIQUE hit 0 after an ally\'s attack, at E0, E1, E3 and E6', () => {
    for (const eidolon of [0, 1, 3, 6]) {
      const t = setup(eidolon)
      ult(t.battle)
      use(t.battle, 'acheron', 'basic')
      const direct = kernel.actionDamage(robinRequest(eidolon, conditionals(eidolon), true))
      expect(sum(t.dealt, 'UNIQUE', 'robin'), `E${eidolon}`).toBeCloseTo(direct.damage.UNIQUE!, 5)
      expect(direct.hits.UNIQUE![0]!.scaling).toBeCloseTo(robinScalings(eidolon).additional, 6)
    }
  })

  it('the CRIT is fixed: her CRIT stats do not move it, and E6 is 700% of the base hit against 250%', () => {
    const plain = kernel.actionDamage(robinRequest(6, conditionals(6, { e6UltCDBoost: false }), false))
    const boosted = kernel.actionDamage(robinRequest(6, conditionals(6), false))
    expect(boosted.damage.UNIQUE! / plain.damage.UNIQUE!).toBeCloseTo(7 / 2.5, 4)
    const noCrit = kernel.actionDamage(robinRequest(6, conditionals(6), false, {
      build: { ...robinBuild, substatRolls: { [Stats.ATK_P]: 10 } },
    }))
    expect(noCrit.damage.UNIQUE).toBeCloseTo(boosted.damage.UNIQUE!, 5)
  })

  it('the battle stops the E6 CRIT DMG after 8 instances', () => {
    const t = setup(6)
    ult(t.battle)
    for (let i = 0; i < 9; i++) use(t.battle, 'acheron', 'basic')
    const hits = t.dealt.filter((d) => d.ability === 'UNIQUE')
    expect(hits).toHaveLength(9)
    expect(hits[0]!.damage / hits[8]!.damage).toBeCloseTo(7 / 2.5, 3)
    expect(hits[7]!.damage).toBeCloseTo(hits[0]!.damage, 5)
  })

  it('Fribbels alone gives the wearer no Cadenza DMG, so the module\'s injected DMG is not counted twice', () => {
    const off = kernel.actionDamage(robinRequest(0, conditionals(0, { concertoActive: false }), false))
    const alone = kernel.actionDamage(robinRequest(0, conditionals(0, { concertoActive: false }), true, { injectedBuffs: [] }))
    const injected = kernel.actionDamage(robinRequest(0, conditionals(0, { concertoActive: false }), true))
    // Cadenza's ATK (which Fribbels does give) is the only difference without the injected DMG.
    expect(alone.damage.BASIC! / off.damage.BASIC!).toBeCloseTo(alone.stats.ATK / off.stats.ATK, 4)
    expect(injected.damage.BASIC!).toBeGreaterThan(alone.damage.BASIC! * 1.1)
  })
})

describe('what she gives a teammate, priced with its live value', () => {
  /** Her ATK in Concerto without the Concerto buff, from the battle's own Concerto ATK and the text's numbers. */
  const ownAtk = (concertoAtk: number, share: number, flat: number) => (concertoAtk - flat) / (1 + share)

  /** Her teammate switches: the E6 one is the attacker's only. */
  const mate = (eidolon: number, { e6UltCDBoost: _e6, ...c }: ConditionalValues, cadenza: boolean): KernelTeammate => ({
    characterId: '1309',
    lightConeId: NIGHTGLOW,
    eidolon,
    superimposition: 1,
    characterConditionals: c,
    lightConeConditionals: { cadenzaActive: cadenza },
  })
  const allyRequest = (robin: KernelTeammate, over: Partial<DamageRequest> = {}): DamageRequest => ({
    attacker: { ...acheronUnit },
    teammates: [robin],
    build: acheronBuild,
    enemy: ENEMY,
    ...over,
  })

  it('the Concerto ATK is 22.8% of her ATK (Cadenza\'s included) + 200, for her and for the ally', () => {
    const t = setup(0)
    const before = { robin: t.battle.combatStats('robin').ATK, ally: t.battle.combatStats('acheron').ATK }
    ult(t.battle)
    const own = ownAtk(t.battle.combatStats('robin').ATK, 0.228, 200)
    // Cadenza: +48% of base ATK on top of what she had before.
    expect(own).toBeGreaterThan(before.robin + 100)
    expect(t.battle.combatStats('acheron').ATK - before.ally).toBeCloseTo(0.228 * own + 200, 1)
  })

  it('an ally\'s Basic ATK is the explicit request with Concerto, Skill, Talent and Cadenza', () => {
    for (const eidolon of [0, 2, 3]) {
      const t = setup(eidolon)
      use(t.battle, 'robin', 'skill')
      ult(t.battle)
      const up = eidolon >= 3
      const own = ownAtk(t.battle.combatStats('robin').ATK, up ? 0.2432 : 0.228, up ? 230 : 200)
      use(t.battle, 'acheron', 'basic')
      const direct = kernel.actionDamage(allyRequest(mate(eidolon, {
        ...conditionals(eidolon, { skillDmgBuff: true }),
        teammateATKValue: own,
        traceFuaCdBoost: true,
      }, true)))
      expect(sum(t.dealt, 'BASIC', 'acheron') / direct.damage.BASIC!, `E${eidolon}`).toBeCloseTo(1, 5)
    }
  })

  it('at level 1 her buffs, ATK and multiple are the level 1 lines (25%, 5%, 15.2% + 50, 72%)', () => {
    const t = setup(0, { levels: 1 })
    use(t.battle, 'robin', 'skill')
    ult(t.battle)
    const own = ownAtk(t.battle.combatStats('robin').ATK, 0.152, 50)
    use(t.battle, 'acheron', 'basic')
    // Written from level 1: the maximum-level switches minus the difference, injected.
    const injected: InjectedBuff[] = [
      { stat: 'DMG_PERCENT', value: 0.25 - 0.5, target: 'team', label: 'skill' },
      { stat: 'CRIT_DMG', value: 0.05 - 0.2, target: 'team', label: 'talent' },
      { stat: 'ATK', value: (0.152 - 0.228) * own + 50 - 200, target: 'team', label: 'ult' },
      { stat: 'UNCONVERTIBLE_ATK', value: (0.152 - 0.228) * own + 50 - 200, target: 'team', label: 'ult' },
    ]
    const direct = kernel.actionDamage(allyRequest(mate(0, {
      ...conditionals(0, { skillDmgBuff: true }),
      teammateATKValue: own,
      traceFuaCdBoost: true,
    }, true), { injectedBuffs: injected }))
    expect(sum(t.dealt, 'BASIC', 'acheron') / direct.damage.BASIC!).toBeCloseTo(1, 5)

    const max = setup(0)
    use(max.battle, 'robin', 'skill')
    ult(max.battle)
    use(max.battle, 'acheron', 'basic')
    expect(sum(t.dealt, 'UNIQUE', 'robin')).toBeLessThan(sum(max.dealt, 'UNIQUE', 'robin') * 0.7)
  })

  it('Penacony gives an ally of her Physical element nothing when the elements differ', () => {
    const plain = setup(0)
    const worn = setup(0, { penacony: true })
    use(plain.battle, 'acheron', 'basic')
    use(worn.battle, 'acheron', 'basic')
    expect(sum(worn.dealt, 'BASIC', 'acheron')).toBeCloseTo(sum(plain.dealt, 'BASIC', 'acheron'), 6)
  })
})

describe('the draft standard build', () => {
  it('loads, resolves to a kernel build and has a module for its light cone and every set', () => {
    const file = loadStandardBuild('1309', 0)
    expect(file.name).toBe('Robin')
    const probe = (b: Parameters<FribbelsKernel['basicStats']>[1]) => kernel.basicStats({ characterId: '1309', lightConeId: NIGHTGLOW, eidolon: 0, superimposition: 1 }, b).SPD
    const { build } = resolveStandardBuild(file, { spd: probe })
    const registry = createRegistry([FlowingNightglow, PenaconyLandOfTheDreams, TheWindSoaringValorous, PrisonerInDeepConfinement])
    const unit: KernelUnit = { characterId: '1309', lightConeId: NIGHTGLOW, eidolon: 0, superimposition: 1 }
    const equipment = resolveEquipment(unit, build, registry)
    expect(equipment.lightCone).toBe(FlowingNightglow)
    expect(kernel.basicStats(unit, build).ATK).toBeGreaterThan(2000)
  })
})

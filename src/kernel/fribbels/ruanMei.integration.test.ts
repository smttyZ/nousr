import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, resolveEquipment } from '../../equipment/equipment'
import { PastSelfInTheMirror } from '../../equipment/pastSelfInTheMirror'
import { SprightlyVonwacq } from '../../equipment/sprightlyVonwacq'
import { WatchmakerMasterOfDreamMachinations } from '../../equipment/watchmakerMasterOfDreamMachinations'
import type { Kit } from '../../kits/kit'
import { RuanMei } from '../../kits/ruanMei'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { ConditionalValues, DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Ruan Mei (1303) through the real kernel: her Basic ATK and her Break DMG (Talent) are Fribbels' BASIC and BREAK numbers for the live
 * state, a teammate is priced with her live buffs, Past Self in Mirror's Break Effect and DMG reach the kernel, and the draft standard
 * build loads and resolves.
 */

const LC = '23019'
const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.HP_P,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.BE,
  substatRolls: { [Stats.BE]: 10 },
}
const allyBuild: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 12, [Stats.CD]: 8 },
}
const allyUnit: KernelUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }
const rmUnit: KernelUnit = { characterId: '1303', lightConeId: LC, eidolon: 0, superimposition: 1 }
const profile = loadEnemyProfile('generic-moc')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const allyKit: Kit = {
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

function setup(toughness = profile.toughness) {
  const rm: MemberSetup = {
    key: 'rm',
    kit: RuanMei,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 104 },
    kernel: { unit: rmUnit, build },
    equipment: { lightCone: PastSelfInTheMirror, sets: [] },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 90 },
    kernel: { unit: allyUnit, build: allyBuild },
  }
  const members = [rm, ally]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile: { ...profile, toughness },
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.member('rm').instance.onBattleStart!({ techniques: false })
  return { battle, dealt }
}

const use = (battle: Battle, who: string, action: string) => battle.member(who).instance.actions[action]!.use()
const ult = (battle: Battle) => {
  battle.party.setEnergy('rm', 130)
  use(battle, 'rm', 'ultimate')
}
const of = (dealt: EngineEvents['damageDealt'][], ability: string, attacker: string) =>
  dealt.filter((d) => d.ability === ability && d.attacker === attacker).map((d) => d.damage)
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

const enemy = (broken: boolean) => ({ count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: broken })

const own = (over: ConditionalValues = {}): ConditionalValues => ({
  skillOvertoneBuff: false,
  teamBEBuff: true,
  ultFieldActive: false,
  e2AtkBoost: false,
  e4BeBuff: false,
  ...over,
})

function rmRequest(c: ConditionalValues, over: Partial<DamageRequest> = {}): DamageRequest {
  return {
    attacker: { ...rmUnit, characterConditionals: c, lightConeConditionals: { postUltDmgBuff: false } },
    teammates: [{ ...allyUnit }],
    build,
    enemy: enemy(false),
    ...over,
  }
}

describe('her own damage', () => {
  it('the trace is on her own side in Fribbels without Overtone, so the kit takes it back', () => {
    const t = setup()
    const be = t.battle.combatStats('rm').BE
    expect(be).toBeGreaterThan(1.8) // rope, traces, Past Self in Mirror's 60% and B1
    use(t.battle, 'rm', 'basic')
    const plain = kernel.actionDamage(rmRequest(own()))
    const fixed = kernel.actionDamage(rmRequest(own(), { injectedBuffs: [{ stat: 'DMG_PERCENT', value: -0.36, target: 'self', label: 'trace' }] }))
    expect(plain.damage.BASIC! / fixed.damage.BASIC!).toBeGreaterThan(1.2)
    expect(sum(of(t.dealt, 'BASIC', 'rm')) / fixed.damage.BASIC!).toBeCloseTo(1, 6)
  })

  it('in Overtone the Basic ATK is Fribbels\' own, trace included', () => {
    const t = setup()
    use(t.battle, 'rm', 'skill')
    use(t.battle, 'rm', 'basic')
    const direct = kernel.actionDamage(rmRequest(own({ skillOvertoneBuff: true })))
    expect(sum(of(t.dealt, 'BASIC', 'rm')) / direct.damage.BASIC!).toBeCloseTo(1, 6)
  })

  it('the break she causes and the Talent\'s 120% are Fribbels\' Break DMG', () => {
    const t = setup(30)
    use(t.battle, 'rm', 'basic')
    const direct = kernel.actionDamage(rmRequest(own(), { enemy: { ...enemy(true), maxToughness: 30 } }))
    const [natural, talent, ...rest] = of(t.dealt, 'BREAK', 'rm')
    expect(rest).toEqual([])
    expect(natural! / direct.damage.BREAK!).toBeCloseTo(1, 6)
    expect(talent! / natural!).toBeCloseTo(1.2, 6)
  })
})

describe('what she gives a teammate', () => {
  const allyRequest = (mate: ConditionalValues, cone: boolean): DamageRequest => ({
    attacker: { ...allyUnit },
    teammates: [{ ...rmUnit, characterConditionals: mate, lightConeConditionals: { postUltDmgBuff: cone } }],
    build: allyBuild,
    enemy: enemy(false),
  })

  it('nothing but Break Effect and SPD before her Skill; all of it and Past Self\'s DMG after Skill and Ultimate', () => {
    const base = { skillOvertoneBuff: false, teamSpdBuff: true, teamBEBuff: true, ultFieldActive: false, e2AtkBoost: false, teamDmgBuff: 0 }
    const before = setup()
    use(before.battle, 'ally', 'basic')
    const off = kernel.actionDamage(allyRequest(base, false))
    expect(sum(of(before.dealt, 'BASIC', 'ally')) / off.damage.BASIC!).toBeCloseTo(1, 6)

    const after = setup()
    use(after.battle, 'rm', 'skill')
    ult(after.battle)
    use(after.battle, 'ally', 'basic')
    const on = kernel.actionDamage(allyRequest({ ...base, skillOvertoneBuff: true, ultFieldActive: true, teamDmgBuff: 0.36 }, true))
    expect(sum(of(after.dealt, 'BASIC', 'ally')) / on.damage.BASIC!).toBeCloseTo(1, 6)
    expect(on.damage.BASIC! / off.damage.BASIC!).toBeGreaterThan(1.5)
    expect(on.stats.breakEfficiency).toBeCloseTo(0.5, 6)
  })
})

describe('the draft standard build', () => {
  it('loads, resolves to a kernel build and has a module for its light cone and every set', () => {
    const file = loadStandardBuild('1303', 0)
    expect(file.name).toBe('Ruan Mei')
    const probe = (b: Parameters<FribbelsKernel['basicStats']>[1]) => kernel.basicStats(rmUnit, b).SPD
    const resolved = resolveStandardBuild(file, { spd: probe })
    const registry = createRegistry([PastSelfInTheMirror, WatchmakerMasterOfDreamMachinations, SprightlyVonwacq])
    const equipment = resolveEquipment(rmUnit, resolved.build, registry)
    expect(equipment.lightCone).toBe(PastSelfInTheMirror)
    expect(kernel.basicStats(rmUnit, resolved.build).SPD).toBeGreaterThanOrEqual(134)
    expect(kernel.basicStats(rmUnit, resolved.build).BE + 0.2).toBeGreaterThanOrEqual(1.8)
  })
})
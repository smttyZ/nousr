import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { createRegistry, resolveEquipment } from '../../equipment/equipment'
import { FleetOfTheAgeless } from '../../equipment/fleetOfTheAgeless'
import { MessengerTraversingHackerspace } from '../../equipment/messengerTraversingHackerspace'
import { PlanetaryRendezvous } from '../../equipment/planetaryRendezvous'
import { Asta } from '../../kits/asta'
import type { Kit } from '../../kits/kit'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { ConditionalValues, DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Asta (1009) through the real kernel: her Basic ATK, Skill per-hit price and Burn are Fribbels' own numbers for the live stacks, a
 * teammate is priced with her ATK stacks, SPD and Fire DMG, Planetary Rendezvous reaches only the wearer's element, Wastelander's
 * menu moves the price, and the draft standard build loads and resolves.
 */

const LC = '21011'
const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.HP_P,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.ATK_P]: 10 },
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
const astaUnit: KernelUnit = { characterId: '1009', lightConeId: LC, eidolon: 0, superimposition: 5 }
const profile = loadEnemyProfile('generic-moc')
const enemy = { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }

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

function setup(cone = true) {
  const asta: MemberSetup = {
    key: 'asta',
    kit: Asta,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 106 },
    kernel: { unit: cone ? astaUnit : { ...astaUnit, lightConeId: '21001' }, build },
    ...(cone && { equipment: { lightCone: PlanetaryRendezvous, sets: [] } }),
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 90 },
    kernel: { unit: allyUnit, build: allyBuild },
  }
  const members = [asta, ally]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: ['Fire', 'Lightning'],
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  return { battle, dealt }
}

const use = (battle: Battle, who: string, action: string) => battle.member(who).instance.actions[action]!.use()
const of = (dealt: EngineEvents['damageDealt'][], ability: string, attacker: string) =>
  dealt.filter((d) => d.ability === ability && d.attacker === attacker).map((d) => d.damage)

const mine = (stacks: number, spd = false): ConditionalValues => ({ talentBuffStacks: stacks, ultSpdBuff: spd, fireDmgBoost: true })

function astaRequest(c: ConditionalValues): DamageRequest {
  return {
    attacker: { ...astaUnit, characterConditionals: c, lightConeConditionals: { alliesSameElement: true } },
    teammates: [{ ...allyUnit }],
    build,
    enemy,
  }
}

describe('her own damage', () => {
  it('Basic ATK is Fribbels\' BASIC, and the next one has the ATK of 2 stacks', () => {
    const t = setup()
    use(t.battle, 'asta', 'basic')
    use(t.battle, 'asta', 'basic')
    const none = kernel.actionDamage(astaRequest(mine(0)))
    const two = kernel.actionDamage(astaRequest(mine(2)))
    const [first, second] = of(t.dealt, 'BASIC', 'asta')
    expect(first! / none.damage.BASIC!).toBeCloseTo(1, 6)
    expect(second! / two.damage.BASIC!).toBeCloseTo(1, 6)
    expect(two.damage.BASIC!).toBeGreaterThan(none.damage.BASIC! * 1.1)
  })

  it('the Skill is priced at 5 x 50% from Fribbels\' SKILL hit, and the Burn is Fribbels\' DOT', () => {
    const t = setup()
    use(t.battle, 'asta', 'skill')
    const none = kernel.actionDamage(astaRequest(mine(0)))
    const hit = none.hits.SKILL![0]!
    expect(of(t.dealt, 'SKILL', 'asta')[0]! / (hit.damage * 2.5 / hit.scaling!)).toBeCloseTo(1, 6)

    const burn = setup()
    use(burn.battle, 'asta', 'basic')
    burn.battle.dots.tick(burn.battle.primary)
    const two = kernel.actionDamage(astaRequest(mine(2)))
    expect(of(burn.dealt, 'DOT', 'asta')[0]! / two.damage.DOT!).toBeCloseTo(1, 6)
  })
})

describe('what she gives a teammate', () => {
  const allyRequest = (c: ConditionalValues): DamageRequest => ({
    attacker: { ...allyUnit },
    teammates: [{ ...astaUnit, characterConditionals: c, lightConeConditionals: { alliesSameElement: true } }],
    build: allyBuild,
    enemy,
  })

  it('ATK per stack, the Ultimate\'s 50 SPD and Fire DMG', () => {
    const t = setup()
    use(t.battle, 'asta', 'basic')
    t.battle.party.setEnergy('asta', 120)
    const before = t.battle.combatStats('ally').SPD
    use(t.battle, 'asta', 'ultimate')
    expect(t.battle.combatStats('ally').SPD - before).toBeCloseTo(50, 6)
    use(t.battle, 'ally', 'basic')
    const direct = kernel.actionDamage(allyRequest(mine(2, true)))
    expect(of(t.dealt, 'BASIC', 'ally')[0]! / direct.damage.BASIC!).toBeCloseTo(1, 6)
  })

  it('Planetary Rendezvous gives a Lightning ally nothing', () => {
    const on = kernel.actionDamage(allyRequest(mine(0)))
    const off = kernel.actionDamage({ ...allyRequest(mine(0)), teammates: [{ ...astaUnit, characterConditionals: mine(0), lightConeConditionals: { alliesSameElement: false } }] })
    expect(on.damage.BASIC!).toBeCloseTo(off.damage.BASIC!, 6)
    // Her own Fire attacks get 24% at S5.
    const self = kernel.actionDamage(astaRequest(mine(0)))
    const without = kernel.actionDamage({ ...astaRequest(mine(0)), attacker: { ...astaUnit, characterConditionals: mine(0), lightConeConditionals: { alliesSameElement: false } } })
    expect(self.damage.BASIC!).toBeGreaterThan(without.damage.BASIC! * 1.1)
  })

  it('Wastelander\'s menu moves the price: debuffed adds CRIT Rate, Imprisoned CRIT DMG too', () => {
    const worn: DamageRequest = { ...allyRequest(mine(0)), build: { ...allyBuild, relicSet1: Sets.WastelanderOfBanditryDesert, relicSet2: Sets.WastelanderOfBanditryDesert } }
    const at = (value: number) => kernel.actionDamage({ ...worn, setConditionals: { [Sets.WastelanderOfBanditryDesert]: value } }).damage.BASIC!
    expect(at(1)).toBeGreaterThan(at(0))
    expect(at(2)).toBeGreaterThan(at(1))
  })
})

describe('the draft standard build', () => {
  it('loads, resolves to a kernel build and has a module for its light cone and every set', () => {
    const file = loadStandardBuild('1009', 0)
    expect(file.name).toBe('Asta')
    const probe = (b: Parameters<FribbelsKernel['basicStats']>[1]) => kernel.basicStats(astaUnit, b).SPD
    const resolved = resolveStandardBuild(file, { spd: probe })
    const registry = createRegistry([PlanetaryRendezvous, MessengerTraversingHackerspace, FleetOfTheAgeless])
    expect(resolveEquipment(astaUnit, resolved.build, registry).lightCone).toBe(PlanetaryRendezvous)
    expect(kernel.basicStats(astaUnit, resolved.build).SPD).toBeGreaterThanOrEqual(134)
  })
})
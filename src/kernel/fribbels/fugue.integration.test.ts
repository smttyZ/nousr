import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { LongRoadLeadsHome } from '../../equipment/longRoadLeadsHome'
import { lightConeWithoutBehaviour } from '../../equipment/equipment'
import { Fugue } from '../../kits/fugue'
import { JingYuan } from '../../kits/jingYuan'
import type { Kit } from '../../kits/kit'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { ConditionalValues, DamageRequest, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Fugue through the real kernel. What these pin:
 * - Her switches give a teammate exactly the text's numbers (Prayer Break Effect, E1 Break Efficiency, E4 Break DMG, DEF, B3).
 * - E4 and Long Road Leads Home reach Super Break DMG as well as Break DMG.
 * - On herself the Prayer works as on a teammate; her Basic ATK priced per 100% is Fribbels' BASIC.
 * - A battle with the real kernel: the damage events match the kernel's prices.
 * - The draft standard build resolves and reaches what it states.
 */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.SpaceSealingStation,
  body: Stats.ATK_P,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.BE,
  substatRolls: { [Stats.BE]: 10 },
}
const CONE = '23035'
const OFF: ConditionalValues = {
  foxianPrayer: false, superBreakDmg: false, defReduction: false, be220Buff: false, weaknessBreakBeStacks: 0, e4BreakDmg: false,
}

/** Her switches as the attacker: her own list has no B3 entries. */
const OWN_OFF: ConditionalValues = { foxianPrayer: false, superBreakDmg: false, defReduction: false, e4BreakDmg: false }

/** Pela's answer with Fugue (at `eidolon`) behind her. */
const withFugue = (eidolon: number, fugue: ConditionalValues = {}, stacks = 0, injected: InjectedBuff[] = []) => {
  const request: DamageRequest = {
    attacker: { characterId: '1106', lightConeId: '20000', eidolon: 0, superimposition: 1 },
    teammates: [{
      characterId: '1225', lightConeId: CONE, eidolon, superimposition: 1,
      characterConditionals: { ...OFF, ...fugue },
      lightConeConditionals: { breakVulnerabilityStacks: stacks },
    }],
    build,
    enemy: { weaknessBroken: true },
    superBreak: true,
    injectedBuffs: injected,
  }
  const r = kernel.actionDamage(request)
  return { superBreak: r.hits.SUPER_BREAK![0]!.damage, breakDmg: r.damage.BREAK!, basic: r.damage.BASIC!, be: r.stats.BE, efficiency: r.stats.breakEfficiency ?? 0 }
}

describe('what she gives a teammate', () => {
  it('Foxian Prayer: +30% Break Effect (33% at E3), E1 +50% Break Efficiency', () => {
    const base = withFugue(0)
    expect(withFugue(0, { foxianPrayer: true }).be - base.be).toBeCloseTo(0.3, 6)
    expect(withFugue(3, { foxianPrayer: true }).be - base.be).toBeCloseTo(0.33, 6)
    expect(withFugue(0, { foxianPrayer: true }).efficiency).toBe(0)
    expect(withFugue(1, { foxianPrayer: true }).efficiency).toBeCloseTo(0.5, 9)
  })

  it('E4: +20% Break DMG, Super Break included, and nothing on a Basic ATK', () => {
    const off = withFugue(4, { foxianPrayer: true })
    const on = withFugue(4, { foxianPrayer: true, e4BreakDmg: true })
    expect(on.breakDmg / off.breakDmg).toBeCloseTo(1.2, 6)
    expect(on.superBreak / off.superBreak).toBeCloseTo(1.2, 6)
    expect(on.basic).toBeCloseTo(off.basic, 6)
  })

  it('Long Road Leads Home: 18% Break DMG taken per stack at S1, Super Break included', () => {
    const [none, one, two] = [withFugue(0, {}, 0), withFugue(0, {}, 1), withFugue(0, {}, 2)]
    expect(one.breakDmg / none.breakDmg).toBeCloseTo(1.18, 6)
    expect(two.breakDmg / none.breakDmg).toBeCloseTo(1.36, 6)
    expect(two.superBreak / none.superBreak).toBeCloseTo(1.36, 6)
    expect(two.basic).toBeCloseTo(none.basic, 6)
  })

  it('Long Road Leads Home: its wearer\'s Break Effect +60% at S1 is Fribbels\' own', () => {
    const be = (lightConeId: string) => kernel.actionDamage({
      attacker: { characterId: '1225', lightConeId, eidolon: 0, superimposition: 1 }, teammates: [], build,
    }).stats.BE
    expect(be(CONE) - be('20000')).toBeCloseTo(0.6, 6)
  })

  it('B3: 6% per stack, 18% at the higher tier', () => {
    const base = withFugue(0)
    expect(withFugue(0, { weaknessBreakBeStacks: 2 }).be - base.be).toBeCloseTo(0.12, 6)
    expect(withFugue(0, { weaknessBreakBeStacks: 2, be220Buff: true }).be - base.be).toBeCloseTo(0.36, 6)
  })

  it('DEF reduction: 18% (20% at E3), the same number as an injected DEF_PEN', () => {
    for (const [eidolon, value] of [[0, 0.18], [3, 0.2]] as const) {
      const on = withFugue(eidolon, { defReduction: true })
      const injected = withFugue(eidolon, {}, 0, [{ stat: 'DEF_PEN', value, target: 'team', label: 'test' }])
      expect(on.basic).toBeCloseTo(injected.basic, 6)
      expect(on.basic).toBeGreaterThan(withFugue(eidolon).basic)
    }
  })
})

describe('on herself', () => {
  const own = (conditionals: ConditionalValues, eidolon = 6) => {
    const r = kernel.actionDamage({
      attacker: {
        characterId: '1225', lightConeId: CONE, eidolon, superimposition: 1,
        characterConditionals: { ...OWN_OFF, torridScorch: true, e6BreakEfficiency: eidolon >= 6, ...conditionals },
        lightConeConditionals: { breakVulnerabilityStacks: 0 },
      },
      teammates: [],
      build,
      enemy: { weaknessBroken: true },
    })
    return { be: r.stats.BE, efficiency: r.stats.breakEfficiency ?? 0, hit: r.hits.BASIC![0]!, breakDmg: r.damage.BREAK! }
  }

  it('the Prayer gives her its Break Effect, E1 efficiency and E4 Break DMG too; E6 adds her own 50%', () => {
    const off = own({})
    const on = own({ foxianPrayer: true })
    expect(on.be - off.be).toBeCloseTo(0.33, 6)
    expect(off.efficiency).toBeCloseTo(0.5, 9)
    expect(on.efficiency).toBeCloseTo(1, 9)
    expect(own({ foxianPrayer: true, e4BreakDmg: true }).breakDmg / on.breakDmg).toBeCloseTo(1.2, 6)
    expect(own({}, 0).efficiency).toBe(0)
  })

  it('her Basic ATK hit is 100% of ATK (110% at E3)', () => {
    expect(own({}, 0).hit.scaling).toBeCloseTo(1.0, 9)
    expect(own({}, 3).hit.scaling).toBeCloseTo(1.1, 9)
  })
})

const attacker: Kit = {
  characterId: '1106',
  path: 'Nihility',
  element: 'Ice',
  maxEnergy: 110,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

describe('in a battle', () => {
  const run = () => {
    const members: MemberSetup[] = [
      {
        key: 'fugue', kit: Fugue, eidolon: 4, affinitiveEidolon: false,
        stats: { maxHp: 1e9, def: 1000, baseSpd: 141 },
        kernel: { unit: { characterId: '1225', lightConeId: CONE, eidolon: 4, superimposition: 1 }, build },
        equipment: { lightCone: LongRoadLeadsHome, sets: [] },
      },
      {
        key: 'pela', kit: attacker, eidolon: 0, affinitiveEidolon: false,
        stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
        kernel: { unit: { characterId: '1106', lightConeId: '20000', eidolon: 0, superimposition: 1 }, build },
        equipment: { lightCone: lightConeWithoutBehaviour({ id: '20000', name: 'x', reason: 'test' }), sets: [] },
      },
    ]
    const battle = new Battle({
      members, policy: [], profile: { ...loadEnemyProfile('generic-moc'), toughness: 30 }, enemyCount: 1,
      weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
    })
    const dealt: EngineEvents['damageDealt'][] = []
    battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
    return { battle, dealt }
  }

  it('breaks, takes Charring, then turns toughness into Super Break with every buff', () => {
    const { battle, dealt } = run()
    const act = (who: string, what: string, target?: string) => battle.member(who).instance.actions[what]!.use(target)
    act('fugue', 'skill', 'pela')
    act('pela', 'basic')
    act('pela', 'basic')
    const last = dealt.filter((d) => d.ability === 'SUPER_BREAK').at(-1)!
    // Prayer (BE 33%, E1 efficiency, E4), Charring 1 stack, DEF reduction 20%, and B3 1 stack at the higher tier: her Break
    // Effect with this build and Long Road Leads Home is over 220%.
    const expected = withFugue(4, { foxianPrayer: true, e4BreakDmg: true, defReduction: true, weaknessBreakBeStacks: 1, be220Buff: true }, 1)
    expect(battle.combatStats('fugue').BE).toBeGreaterThanOrEqual(2.2)
    // 30 toughness at +50% efficiency is 1.5 units.
    expect(expected.efficiency).toBeCloseTo(0.5, 9)
    expect(last.damage / expected.superBreak).toBeCloseTo(1.5, 6)
  })

  it('reports Break DMG for the Cloudflame question', () => {
    const r = kernel.actionDamage({
      attacker: { characterId: '1225', lightConeId: CONE, eidolon: 0, superimposition: 1, characterConditionals: OWN_OFF },
      teammates: [],
      build,
      enemy: { weaknessBroken: true, maxToughness: 480 },
    })
    console.log('cloudflame', { breakDmg: r.damage.BREAK, be: r.stats.BE })
  })
})

describe('a full run with Jing Yuan', () => {
  it('runs, and Lightning-Lord spreads the DEF reduction for its owner but deals no Super Break DMG', () => {
    const none = lightConeWithoutBehaviour({ id: '20000', name: 'x', reason: 'test' })
    const members: MemberSetup[] = [
      {
        key: 'fugue', kit: Fugue, eidolon: 2, affinitiveEidolon: false,
        stats: { maxHp: 1e9, def: 1000, baseSpd: 151 },
        kernel: { unit: { characterId: '1225', lightConeId: CONE, eidolon: 2, superimposition: 1 }, build },
        equipment: { lightCone: LongRoadLeadsHome, sets: [] },
      },
      {
        key: 'jy', kit: JingYuan, eidolon: 0, affinitiveEidolon: false,
        stats: { maxHp: 1e9, def: 1000, baseSpd: 134 },
        kernel: { unit: { characterId: '1204', lightConeId: '20000', eidolon: 0, superimposition: 1 }, build },
        equipment: { lightCone: none, sets: [] },
      },
    ]
    const battle = new Battle({
      members,
      policy: [
        { unit: 'fugue', use: 'ultimate', when: [] },
        { unit: 'fugue', use: 'skill', target: 'jy', when: [{ what: 'fugue.torrid_turns_left', max: 0 }] },
        { unit: 'fugue', use: 'basic', when: [] },
        { unit: 'jy', use: 'ultimate', when: [] },
        { unit: 'jy', use: 'skill', when: [] },
        { unit: 'jy', use: 'basic', when: [] },
      ],
      profile: loadEnemyProfile('generic-moc'), enemyCount: 3, weaknesses: 'all', cycles: 5,
      start: { energy: 0.5, skillPoints: 3, techniques: true }, kernel,
    })
    let lord = false
    let lordActions = 0
    let superBreakDuringLord = 0
    let superBreakOther = 0
    battle.timeline.bus.on('actionStarted', (a) => {
      lord = a.summon !== undefined
      if (lord) lordActions += 1
    })
    battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability !== 'SUPER_BREAK') return
      if (lord) superBreakDuringLord += 1
      else superBreakOther += 1
    })
    const result = battle.run()
    expect(lordActions).toBeGreaterThan(0)
    expect(superBreakOther).toBeGreaterThan(0)
    expect(superBreakDuringLord).toBe(0)
    expect(result.damageByAbility.jy!.SUPER_BREAK).toBeGreaterThan(0)
    expect(result.totalDamage).toBeGreaterThan(0)
    console.log('run', { total: result.totalDamage, byAbility: result.damageByAbility, lordActions })
  })
})

describe('standard build 1225', () => {
  it('resolves, and reaches its SPD target without distributed SPD rolls', () => {
    const file = loadStandardBuild('1225', 0)
    const { build: resolved } = resolveStandardBuild(file)
    const stats = kernel.basicStats({ characterId: '1225', lightConeId: CONE, eidolon: 0, superimposition: 1 }, resolved)
    expect(stats.SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
    console.log('standard build', { SPD: stats.SPD, BE: stats.BE, ATK: stats.ATK })
  })
})

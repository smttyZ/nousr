import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { BoneCollectionsSereneDemesne, PrisonerInDeepConfinement, ThoseManySprings } from '../../equipment'
import { DivineQueryingMasterSmith } from '../../equipment/divineQueryingMasterSmith'
import { ReforgedInHellfire } from '../../equipment/reforgedInHellfire'
import { Jiaoqiu } from '../../kits/jiaoqiu'
import { MortenaxBlade, mortenaxBladeScalings } from '../../kits/mortenaxBlade'
import type { DamageRequest, KernelBuild, KernelTeammate } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Mortenax Blade through the real kernel: every hit NouSR deals is priced as Fribbels prices it for the state the text
 * gives, with the switches written here by hand. Actions are driven by hand.
 */
const build: KernelBuild = {
  relicSet1: Sets.DivineQueryingMasterSmith,
  relicSet2: Sets.DivineQueryingMasterSmith,
  ornamentSet: Sets.BoneCollectionsSereneDemesne,
  body: Stats.CD,
  feet: Stats.HP_P,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.HP_P,
  substatRolls: { [Stats.HP_P]: 8, [Stats.CR]: 8, [Stats.CD]: 8 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1507', lightConeId: '23059', eidolon, superimposition: 1 })

interface State {
  fury: boolean
  purgatory: boolean
  /** The set's menu: 0 off, 1 CRIT DMG, 2 CRIT DMG and team DMG. */
  set: 0 | 1 | 2
}

const request = (eidolon: number, state: State, teammates: KernelTeammate[] = []): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: { infiniteFuryActive: state.fury, ultZone: state.fury, e1ResPen: true, e2FuaDmgBoost: true, e4DmgBoost: true, e6EnhancedUlt: true },
    lightConeConditionals: { purgatoryState: state.purgatory },
  },
  teammates,
  build,
  setConditionals: { [Sets.DivineQueryingMasterSmith]: state.set },
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!

const mortenax = (eidolon: number): MemberSetup => ({
  key: 'mb',
  kit: MortenaxBlade,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(eidolon), build },
  equipment: { lightCone: ReforgedInHellfire, sets: [{ module: DivineQueryingMasterSmith, pieces: 4 }, { module: BoneCollectionsSereneDemesne, pieces: 2 }] },
})

function battleOf(members: MemberSetup[]) {
  const battle = new Battle({ members, policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const act = (name: string, ability: string) => {
    const before = dealt.length
    battle.member('mb').instance.actions[name]!.use()
    return dealt.slice(before).filter((d) => d.ability === ability).reduce((sum, d) => sum + d.damage, 0)
  }
  const ult = () => {
    battle.party.setEnergy('mb', 160)
    return act('ultimate', 'ULT')
  }
  return { battle, act, ult, dealt }
}

describe('Mortenax Blade: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 2, 3, 5, 6]) {
    it(`E${eidolon}: multiples`, () => {
      const s = mortenaxBladeScalings(eidolon)
      const r = request(eidolon, { fury: true, purgatory: false, set: 0 })
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.enhancedBasic, 12)
      expect(hit(request(eidolon, { fury: false, purgatory: false, set: 0 }), 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.tenax * (eidolon >= 6 ? 1.5 : 1), 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skillAoe + 4 * s.skillBounce, 12)
      expect(hit(r, 'FUA').scaling).toBeCloseTo(s.skillAoe + 4 * s.skillBounce, 12)
    })
  }
})

describe('Mortenax Blade through the real kernel', () => {
  for (const eidolon of [0, 2, 6]) {
    it(`E${eidolon}: Basic, Ultimate, enhanced Basic, Skill, Tenax and the extra Skill`, () => {
      const t = battleOf([mortenax(eidolon)])
      expect(t.act('basic', 'BASIC')).toBeCloseTo(hit(request(eidolon, { fury: false, purgatory: false, set: 0 }), 'BASIC').damage, 6)
      t.ult()
      // The Bind is a DEF reduction by the wearer: Comburent and the CRIT DMG against it. No Purgatory before a Skill.
      expect(t.act('basic', 'BASIC')).toBeCloseTo(hit(request(eidolon, { fury: true, purgatory: false, set: 2 }), 'BASIC').damage, 6)
      expect(t.act('skill', 'SKILL')).toBeCloseTo(hit(request(eidolon, { fury: true, purgatory: false, set: 2 }), 'SKILL').damage, 6)
      expect(t.ult()).toBeCloseTo(hit(request(eidolon, { fury: true, purgatory: true, set: 2 }), 'ULT').damage, 6)
      let extra = 0
      for (let i = 0; i < 12 && extra === 0; i++) extra = t.act('basic', 'FUA')
      expect(extra).toBeCloseTo(hit(request(eidolon, { fury: true, purgatory: true, set: 2 }), 'FUA').damage, 6)
    })
  }

  it('a Bind that lapsed in the Fury takes its DEF and DMG taken off the price', () => {
    const t = battleOf([mortenax(0)])
    t.ult()
    const full = t.act('basic', 'BASIC')
    t.battle.timeline.modifiers.remove('enemy1', 'mortenax_blade.balefire_bind:mb')
    const without = t.act('basic', 'BASIC')
    // The Basic ATK itself re-binds after it hits (the Talent), so only the hit between sees none.
    expect(without).toBeLessThan(full * 0.65)
  })
  for (const eidolon of [0, 2]) {
    it(`E${eidolon}: a teammate's Basic ATK gets his Zone, Bind and Comburent as Fribbels gives them`, () => {
      const jqUnit = { characterId: '1218', lightConeId: '23029', eidolon: 0, superimposition: 1 }
      const jqBuild: KernelBuild = { ...build, relicSet1: Sets.PrisonerInDeepConfinement, relicSet2: Sets.PrisonerInDeepConfinement, ornamentSet: Sets.PanCosmicCommercialEnterprise }
      const jq: MemberSetup = {
        key: 'jq',
        kit: Jiaoqiu,
        eidolon: 0,
        affinitiveEidolon: false,
        stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
        kernel: { unit: jqUnit, build: jqBuild },
        equipment: { lightCone: ThoseManySprings, sets: [{ module: PrisonerInDeepConfinement, pieces: 4 }] },
      }
      const t = battleOf([mortenax(eidolon), jq])
      t.ult()
      t.dealt.length = 0
      t.battle.member('jq').instance.actions.basic!.use()
      const expected = kernel.actionDamage({
        attacker: {
          ...jqUnit,
          characterConditionals: { ashenRoastStacks: 0, ultFieldActive: false, ehrToAtkBoost: true, e1DmgBoost: true, e2Dot: true, e6ResShred: true },
          lightConeConditionals: { unarmoredVulnerability: false, corneredVulnerability: false },
        },
        teammates: [{
          ...unit(eidolon),
          characterConditionals: { ultZone: true, e1ResPen: true, e2FuaDmgBoost: true, e4DmgBoost: true },
          lightConeConditionals: { purgatoryState: false },
          teamRelicSet: Sets.DivineQueryingMasterSmith,
        }],
        build: jqBuild,
        setConditionals: { [Sets.PrisonerInDeepConfinement]: 0 },
        enemy: request(0, { fury: true, purgatory: false, set: 0 }).enemy!,
      }).hits.BASIC![0]!.damage
      expect(t.dealt.find((d) => d.attacker === 'jq' && d.ability === 'BASIC')!.damage).toBeCloseTo(expected, 6)
    })
  }
})

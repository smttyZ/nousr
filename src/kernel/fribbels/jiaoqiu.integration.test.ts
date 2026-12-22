import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { AlongThePassingShore, PrisonerInDeepConfinement, ThoseManySprings } from '../../equipment'
import { Acheron } from '../../kits/acheron'
import { Jiaoqiu, jiaoqiuScalings } from '../../kits/jiaoqiu'
import type { DamageRequest, KernelBuild, KernelTeammate } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Jiaoqiu through the real kernel: every hit NouSR deals is priced as Fribbels prices it for the enemy's state, with
 * the switches written here from the in-game text. Actions are driven by hand.
 */
const build: KernelBuild = {
  relicSet1: Sets.PrisonerInDeepConfinement,
  relicSet2: Sets.PrisonerInDeepConfinement,
  ornamentSet: Sets.PanCosmicCommercialEnterprise,
  body: Stats.EHR,
  feet: Stats.SPD,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.ATK_P]: 12, [Stats.CR]: 6, [Stats.CD]: 6 },
}
const acheronBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.SpaceSealingStation,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 10, [Stats.CD]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number, superimposition = 1) => ({ characterId: '1218', lightConeId: '23029', eidolon, superimposition })
const acheronUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }

interface State {
  stacks: number
  zone: boolean
  lc: 'none' | 'unarmored' | 'cornered'
}
const FRESH: State = { stacks: 0, zone: false, lc: 'none' }
const lcOf = (lc: State['lc']) => ({ unarmoredVulnerability: lc !== 'none', corneredVulnerability: lc === 'cornered' })

const request = (eidolon: number, state: State, superimposition = 1, teammates: KernelTeammate[] = []): DamageRequest => ({
  attacker: {
    ...unit(eidolon, superimposition),
    characterConditionals: { ashenRoastStacks: state.stacks, ultFieldActive: state.zone, ehrToAtkBoost: true, e1DmgBoost: true, e2Dot: true, e6ResShred: true },
    lightConeConditionals: lcOf(state.lc),
  },
  teammates,
  build,
  setConditionals: { [Sets.PrisonerInDeepConfinement]: state.stacks > 0 ? 1 : 0 },
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!

const jiaoqiu = (eidolon: number): MemberSetup => ({
  key: 'jq',
  kit: Jiaoqiu,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(eidolon), build },
  equipment: { lightCone: ThoseManySprings, sets: [{ module: PrisonerInDeepConfinement, pieces: 4 }] },
})
const acheron: MemberSetup = {
  key: 'ach',
  kit: Acheron,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: acheronUnit, build: acheronBuild },
  equipment: { lightCone: AlongThePassingShore, sets: [] },
}

function battleOf(members: MemberSetup[]) {
  const battle = new Battle({ members, policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const after = (run: () => void) => {
    const before = dealt.length
    run()
    return dealt.slice(before).filter((d) => d.ability !== 'BREAK').reduce((sum, d) => sum + d.damage, 0)
  }
  const act = (who: string, name: string) => after(() => battle.member(who).instance.actions[name]!.use())
  const dot = () => after(() => battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 } as TurnInfo))
  const ult = () => {
    battle.party.setEnergy('jq', 100)
    return act('jq', 'ultimate')
  }
  return { battle, act, dot, ult }
}

describe('Jiaoqiu: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 2, 3, 5, 6]) {
    it(`E${eidolon}: BASIC, SKILL, ULT and DOT multiples`, () => {
      const s = jiaoqiuScalings(eidolon)
      const r = request(eidolon, { stacks: 1, zone: true, lc: 'none' })
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skillMain, 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      expect(hit(r, 'DOT').scaling).toBeCloseTo(s.dot + (eidolon >= 2 ? 3 : 0), 12)
    })
  }

  it('the DoT is the Basic ATK\'s price per 100% without the CRIT factor', () => {
    const r = request(0, { stacks: 3, zone: false, lc: 'none' })
    const { CR, CD } = kernel.actionDamage(r).stats
    expect(rate(hit(r, 'DOT'))).toBeCloseTo(rate(hit(r, 'BASIC')) / (1 + Math.min(1, CR) * CD), 6)
  })

  it('the light cone\'s Effect Hit Rate is in the stats, and Hearth Kindle reaches its 240% cap', () => {
    const stats = kernel.actionDamage(request(0, FRESH)).stats
    expect(stats.EHR).toBeGreaterThan(1.4)
    const without = request(0, FRESH)
    without.attacker.characterConditionals!.ehrToAtkBoost = false
    const base = kernel.actionDamage(without).stats
    expect((stats.ATK - base.ATK) / 2.4).toBeGreaterThan(500)
  })
})

describe('Jiaoqiu through the real kernel', () => {
  for (const eidolon of [0, 2, 6]) {
    it(`E${eidolon}: Basic, DoT, Skill, Ultimate, DoT, each priced for the enemy as it stands`, () => {
      const { battle, act, dot, ult } = battleOf([jiaoqiu(eidolon)])
      const cap = eidolon >= 6 ? 9 : 5
      const n = eidolon >= 1 ? 2 : 1
      expect(act('jq', 'basic')).toBeCloseTo(hit(request(eidolon, FRESH), 'BASIC').damage, 6)
      // Roasted by the Talent and, the DoT being there when the action ended, Cornered.
      expect(dot()).toBeCloseTo(hit(request(eidolon, { stacks: n, zone: false, lc: 'cornered' }), 'DOT').damage, 6)
      expect(act('jq', 'skill')).toBeCloseTo(hit(request(eidolon, { stacks: n, zone: false, lc: 'cornered' }), 'SKILL').damage, 6)
      const stacks = Math.min(cap, n + 1 + n)
      expect(battle.member('jq').instance.quantities!.ashen_roast!()).toBe(stacks)
      expect(ult()).toBeCloseTo(hit(request(eidolon, { stacks, zone: true, lc: 'cornered' }), 'ULT').damage, 6)
      expect(dot()).toBeCloseTo(hit(request(eidolon, { stacks: Math.min(cap, stacks + n), zone: true, lc: 'cornered' }), 'DOT').damage, 6)
    })
  }

  it('with Acheron: her hits are priced with his stacks, Zone and light cone, and his actions fill her Slashed Dream', () => {
    const { battle, act, ult } = battleOf([jiaoqiu(0), acheron])
    const price = (state: State, ability: string, debuffed: boolean) =>
      kernel.actionDamage({
        attacker: {
          ...acheronUnit,
          characterConditionals: { crimsonKnotStacks: 0, stygianResurgeHitsOnTarget: 0, thunderCoreStacks: 0, nihilityTeammatesBuff: true, e1EnemyDebuffed: debuffed, e4UltVulnerability: true, e6UltBuffs: true },
          lightConeConditionals: { emptyBubblesDebuff: true },
        },
        teammates: [{ ...unit(0), characterConditionals: { ashenRoastStacks: state.stacks, ultFieldActive: state.zone, e1DmgBoost: true, e6ResShred: true }, lightConeConditionals: lcOf(state.lc) }],
        build: acheronBuild,
        enemy: request(0, state).enemy!,
      }).hits[ability]![0]!.damage
    const dream = () => battle.member('ach').instance.quantities!.slashed_dream!()

    const fresh = act('ach', 'basic')
    expect(fresh).toBeCloseTo(price(FRESH, 'BASIC', false), 6)
    expect(dream()).toBe(1) // her own light cone's Mirage Fizzle
    act('jq', 'basic')
    expect(dream()).toBe(2)
    ult()
    expect(dream()).toBe(3)
    expect(act('ach', 'basic')).toBeCloseTo(price({ stacks: 2, zone: true, lc: 'cornered' }, 'BASIC', true), 6)
    // Zone vulnerability is for Ultimate DMG only: it changes no Basic ATK.
    expect(price({ stacks: 2, zone: true, lc: 'cornered' }, 'BASIC', true)).toBeCloseTo(price({ stacks: 2, zone: false, lc: 'cornered' }, 'BASIC', true), 6)
    expect(price({ stacks: 2, zone: true, lc: 'cornered' }, 'ULT', true)).toBeGreaterThan(price({ stacks: 2, zone: false, lc: 'cornered' }, 'ULT', true))
  })
})

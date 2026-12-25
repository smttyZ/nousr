import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { CosmicLifeSciencesInstitute } from '../../equipment/cosmicLifeSciencesInstitute'
import { IAmAsYouBehold } from '../../equipment/iAmAsYouBehold'
import { ScholarLostInErudition } from '../../equipment/scholarLostInErudition'
import { Gilgamesh, gilgameshScalings } from '../../kits/gilgamesh'
import type { Kit } from '../../kits/kit'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, InjectedBuff, KernelBuild, KernelTeammate } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Gilgamesh through the real kernel: each action of the kit on one enemy is priced as Fribbels prices it for the state the
 * text gives, with the switches written here by hand.
 */
const build: KernelBuild = {
  relicSet1: Sets.ScholarLostInErudition,
  relicSet2: Sets.ScholarLostInErudition,
  ornamentSet: Sets.CosmicLifeSciencesInstitute,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 4, [Stats.CR]: 8, [Stats.CD]: 8 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number, superimposition = 1) => ({ characterId: '1509', lightConeId: '23062', eidolon, superimposition })
/** Pela as a bystander with everything of hers off: she is here to use an Ultimate. */
const mateUnit = { characterId: '1106', lightConeId: '21001', eidolon: 0, superimposition: 1 }
const mateOff = { teamEhrBuff: false, ultDefPenDebuff: false, e4SkillResShred: false }
const mateRequest: KernelTeammate = { ...mateUnit, characterConditionals: mateOff }

interface State {
  ack?: boolean
  burden?: boolean
  hauteur?: number
  interest?: number
  golden?: number
  scholar?: boolean
}

const request = (eidolon: number, state: State = {}, teammates: KernelTeammate[] = [mateRequest]): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      herosHauteurStacks: state.hauteur ?? 0,
      interestSpdStacks: state.interest ?? 0,
      kingsAcknowledgement: state.ack ?? false,
      kingsBurden: state.burden ?? false,
      a6TeamBuff: true,
      e6ResPen: eidolon >= 6,
      goldenRuleStacks: state.golden ?? 0,
    },
    lightConeConditionals: { kingsEntertainment: true, ultimateEnergyDmgBoost: true },
  },
  teammates,
  build,
  setConditionals: { [Sets.ScholarLostInErudition]: state.scholar ?? false },
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!

const mateKit: Kit = {
  characterId: '1106',
  path: 'Nihility',
  element: 'Ice',
  maxEnergy: 110,
  create: (battle, self) => ({
    actions: {
      ultimate: {
        kind: 'ultimate',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => battle.party.setEnergy(self.key, 0)),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({ characterConditionals: mateOff }),
  }),
}

const gil = (eidolon: number): MemberSetup => ({
  key: 'gil',
  kit: Gilgamesh,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 97 },
  kernel: { unit: unit(eidolon), build },
  equipment: { lightCone: IAmAsYouBehold, sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: CosmicLifeSciencesInstitute, pieces: 2 }] },
})
const mate: MemberSetup = {
  key: 'mate',
  kit: mateKit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: mateUnit, build },
}

function battleOf(eidolon: number) {
  const battle = new Battle({ members: [gil(eidolon), mate], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel })
  battle.member('gil').instance.onBattleStart!({ techniques: false })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const act = (name: string) => {
    const before = dealt.length
    battle.member('gil').instance.actions[name]!.use()
    return dealt.slice(before).reduce((sum, d) => sum + d.damage, 0)
  }
  const ult = () => {
    battle.party.setEnergy('gil', 360)
    return act('ultimate')
  }
  const mateUlt = () => {
    battle.party.setEnergy('mate', 110)
    battle.member('mate').instance.actions.ultimate!.use()
  }
  return { battle, act, ult, mateUlt }
}

describe("Gilgamesh: Fribbels' hits agree with the kit text", () => {
  for (const eidolon of [0, 2, 3, 5, 6]) {
    it(`E${eidolon}: multiples against one enemy`, () => {
      const s = gilgameshScalings(eidolon)
      const r = request(eidolon)
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill + (eidolon >= 2 ? 1 : 0), 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult + 10 * (s.bounce + (eidolon >= 6 ? 0.8 : 0)), 12)
    })
  }
})

describe('Gilgamesh through the real kernel', () => {
  for (const eidolon of [0, 1, 2, 6]) {
    it(`E${eidolon}: Basic, Skill and Ultimate equal Fribbels' own numbers`, () => {
      const t = battleOf(eidolon)
      const e2 = eidolon >= 2 ? 5 : 0
      const state = (points: number): State => ({ interest: points, hauteur: Math.min(6, points) })
      expect(t.act('basic')).toBeCloseTo(hit(request(eidolon, state(e2)), 'BASIC').damage, 6)
      // The teammate's Ultimate: Burden, 2 Interest, 1 Golden Rule.
      t.mateUlt()
      const golden = eidolon >= 6 ? 1 : 0
      expect(t.act('skill')).toBeCloseTo(hit(request(eidolon, { ...state(e2 + 2), ack: true, burden: true, golden }), 'SKILL').damage, 6)
      // The Skill cleared Interest; the Ultimate gives 2 (E2: 7) before it hits. Burden and Acknowledgement are still up.
      const gainedByUlt = 2 + e2
      const after: State = { interest: gainedByUlt, hauteur: Math.min(6, e2 + 2 + gainedByUlt), ack: true, burden: true, golden }
      expect(t.ult()).toBeCloseTo(hit(request(eidolon, after), 'ULT').damage, 6)
      // Scholar: the Skill after an Ultimate.
      expect(t.act('skill')).toBeCloseTo(hit(request(eidolon, { ...after, golden: 0, scholar: true }), 'SKILL').damage, 6)
    })
  }

  it('B3: +20% and +1% per point of Max Energy above 140, capped at +100% more, for him', () => {
    const on = kernel.actionDamage(request(0)).stats
    const off = request(0)
    off.attacker.characterConditionals!.a6TeamBuff = false
    expect(on.CD - kernel.actionDamage(off).stats.CD).toBeCloseTo(1.2, 9)
  })

  it('Cosmic Life Sciences: +32% DMG at 360 Max Energy, as much as an injected 32%', () => {
    const bare = { ...request(0), build: { ...build, ornamentSet: '' } }
    const injected: InjectedBuff[] = [{ stat: 'DMG_PERCENT', value: 0.32, target: 'self' }]
    expect(hit(request(0), 'SKILL').damage).toBeCloseTo(hit({ ...bare, injectedBuffs: injected }, 'SKILL').damage, 6)
    expect(hit(request(0), 'SKILL').damage).toBeGreaterThan(hit(bare, 'SKILL').damage)
  })

  it("the light cone's ATK is in Fribbels' stats, by superimposition", () => {
    const at = (level: number) => kernel.basicStats(unit(0, level), build).ATK
    expect(at(5)).toBeGreaterThan(at(1))
  })

  it('E6: the RES PEN taken off a memosprite ability leaves it as without Gilgamesh E6', () => {
    const castorice = (penetration: boolean, cancel: boolean): DamageRequest => ({
      attacker: { characterId: '1407', lightConeId: '23040', eidolon: 0, superimposition: 1 },
      teammates: [{ ...unit(6), characterConditionals: { a6TeamBuff: false, kingsAcknowledgement: false, e6ResPen: penetration } }],
      build,
      ...(cancel && { injectedBuffs: [{ stat: 'RES_PEN', value: -0.2, target: 'team', abilityKind: 'MEMO_SKILL' }] }),
      enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
    })
    expect(hit(castorice(true, true), 'MEMO_SKILL').damage).toBeCloseTo(hit(castorice(false, false), 'MEMO_SKILL').damage, 6)
    expect(hit(castorice(true, false), 'MEMO_SKILL').damage).toBeGreaterThan(hit(castorice(false, false), 'MEMO_SKILL').damage)
    expect(hit(castorice(true, true), 'SKILL').damage).toBeCloseTo(hit(castorice(true, false), 'SKILL').damage, 6)
  })
})

describe('Gilgamesh: the draft standard build', () => {
  it('loads, reaches its SPD target and runs', () => {
    const me = unit(0)
    const { build: standard, report } = resolveStandardBuild(loadStandardBuild('1509', 0), { spd: (b) => kernel.basicStats(me, b).SPD })
    expect(report.spd?.missedBy).toBeUndefined()
    const basic = kernel.basicStats(me, standard)
    expect(basic.SPD).toBeGreaterThanOrEqual(133.34)
    const member: MemberSetup = {
      ...gil(0),
      stats: { maxHp: basic.HP * 1000, def: basic.DEF, baseSpd: basic.baseSPD, spdFlat: basic.SPD - basic.baseSPD, energyRegen: basic.ERR },
      kernel: { unit: me, build: standard },
    }
    const battle = new Battle({
      members: [member],
      policy: [{ unit: 'gil', use: 'ultimate', when: [] }, { unit: 'gil', use: 'skill', when: [] }, { unit: 'gil', use: 'basic', when: [] }],
      profile,
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 2,
      start: { energy: 1, skillPoints: 3, techniques: true },
      kernel,
    })
    expect(battle.run().totalDamage).toBeGreaterThan(0)
  })
})

import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { PrisonerInDeepConfinement } from '../../equipment/prisonerInDeepConfinement'
import { RevelryByTheSea } from '../../equipment/revelryByTheSea'
import { WhyDoesTheOceanSing } from '../../equipment/whyDoesTheOceanSing'
import { Hysilens, hysilensScalings, STATE_TYPES, stateId } from '../../kits/hysilens'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Hysilens through the real kernel: every hit NouSR deals is priced as Fribbels prices it for the enemy's state, with the
 * switches written here from the in-game text. All four states are put on by hand first, so nothing is uncertain.
 */
const build: KernelBuild = {
  relicSet1: Sets.PrisonerInDeepConfinement,
  relicSet2: Sets.PrisonerInDeepConfinement,
  ornamentSet: Sets.RevelryByTheSea,
  body: Stats.EHR,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.ATK]: 10, [Stats.EHR]: 5 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1410', lightConeId: '23047', eidolon, superimposition: 1 })

interface State {
  zone: boolean
  stacks: number
}

const request = (eidolon: number, state: State): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      skillVulnerability: false,
      ultZone: state.zone,
      e4ResPen: state.zone,
      e1Buffs: true,
      ultDotStacks: eidolon >= 6 ? 12 : 8,
      e6Buffs: true,
      ehrToDmg: true,
      dotDetonation: false,
      tickCoefficient: 1,
      cyreneSpecialEffect: false,
    },
    lightConeConditionals: { dotVulnStacks: state.stacks, spdBuff: false },
  },
  teammates: [],
  build,
  setConditionals: { [Sets.PrisonerInDeepConfinement]: 3 },
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string, index = 0) => kernel.actionDamage(r).hits[ability]![index]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!

describe('Hysilens: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 1, 3, 5, 6]) {
    it(`E${eidolon}: BASIC, SKILL, ULT, the four states and the Zone's DoT`, () => {
      const s = hysilensScalings(eidolon)
      const r = request(eidolon, { zone: true, stacks: 6 })
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      // Fribbels folds E1's copy into the one hit.
      for (let i = 0; i < 4; i++) expect(hit(r, 'DOT', i).scaling).toBeCloseTo(s.state * (eidolon >= 1 ? 2 : 1), 12)
      expect(hit(r, 'DOT', 4).scaling).toBeCloseTo(s.zoneDot * (eidolon >= 6 ? 12 : 8), 12)
    })
  }
})

const hysilens = (eidolon: number): MemberSetup => ({
  key: 'hy',
  kit: Hysilens,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(eidolon), build },
  equipment: {
    lightCone: WhyDoesTheOceanSing,
    sets: [{ module: PrisonerInDeepConfinement, pieces: 4 }, { module: RevelryByTheSea, pieces: 2 }],
  },
})

describe('Hysilens through the real kernel', () => {
  for (const eidolon of [0, 1, 6]) {
    it(`E${eidolon}: the states' turn, then the Ultimate with its detonation and the Zone's DoTs`, () => {
      const battle = new Battle({ members: [hysilens(eidolon)], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel })
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      const after = (run: () => void) => {
        const before = dealt.length
        run()
        return dealt.slice(before).filter((d) => d.ability !== 'BREAK').reduce((sum, d) => sum + d.damage, 0)
      }
      const copies = eidolon >= 1 ? [false, true] : [false]
      for (const type of STATE_TYPES) {
        for (const copy of copies) {
          battle.applyDebuff({ id: stateId(type, 'hy', copy), target: 'enemy1', source: 'hy', duration: { turns: 2, tick: 'turnStart' } })
        }
      }
      const s = hysilensScalings(eidolon)
      const states = (state: State) =>
        [0, 1, 2, 3].reduce((sum, i) => sum + rate(hit(request(eidolon, state), 'DOT', i)) * s.state, 0) * copies.length

      // Her four states (copies included) and Enthrallment.
      const before: State = { zone: false, stacks: Math.min(6, 4 * copies.length + 1) }
      const tick = after(() => battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 } as TurnInfo))
      expect(tick).toBeCloseTo(states(before), 6)

      const inZone: State = { zone: true, stacks: 6 }
      const instances = Math.min(eidolon >= 6 ? 12 : 8, 4 * copies.length)
      const expected = rate(hit(request(eidolon, inZone), 'ULT')) * s.ult
        + 1.5 * states(inZone)
        + instances * rate(hit(request(eidolon, inZone), 'DOT', 4)) * s.zoneDot
      battle.party.setEnergy('hy', 110)
      expect(after(() => battle.member('hy').instance.actions.ultimate!.use())).toBeCloseTo(expected, 5)
    })
  }

  it('Revelry by the Sea: her ATK is past 2400, so dropping the set lowers the DoT', () => {
    const with2pc = request(0, { zone: false, stacks: 0 })
    const without = { ...with2pc, build: { ...build, ornamentSet: Sets.SpaceSealingStation } }
    expect(rate(hit(with2pc, 'DOT'))).toBeGreaterThan(rate(hit(without, 'DOT')))
  })
})

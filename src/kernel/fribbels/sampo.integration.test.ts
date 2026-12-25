import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { EyesOfThePrey } from '../../equipment/eyesOfThePrey'
import { PrisonerInDeepConfinement } from '../../equipment/prisonerInDeepConfinement'
import { RevelryByTheSea } from '../../equipment/revelryByTheSea'
import { Sampo, sampoScalings } from '../../kits/sampo'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Sampo through the real kernel: every hit NouSR deals is priced as Fribbels prices it for the enemy's state, with the
 * switches written here from the in-game text.
 */
const build: KernelBuild = {
  relicSet1: Sets.PrisonerInDeepConfinement,
  relicSet2: Sets.PrisonerInDeepConfinement,
  ornamentSet: Sets.RevelryByTheSea,
  body: Stats.ATK_P,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 6, [Stats.ATK]: 10, [Stats.EHR]: 7 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1108', lightConeId: '21008', eidolon, superimposition: 5 })

interface State {
  taken: boolean
  /** DoTs on the enemy. */
  dots: number
}

const request = (eidolon: number, state: State, equipped: KernelBuild = build): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      targetDotTakenDebuff: state.taken,
      skillExtraHits: sampoScalings(eidolon).extraHits,
      targetWindShear: true,
      tickCoefficient: 1,
    },
    lightConeConditionals: {},
  },
  teammates: [],
  build: equipped,
  setConditionals: { [Sets.PrisonerInDeepConfinement]: state.dots },
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!

describe('Sampo: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 1, 3, 5, 6]) {
    it(`E${eidolon}: BASIC, SKILL, ULT and one stack of Wind Shear`, () => {
      const s = sampoScalings(eidolon)
      const r = request(eidolon, { taken: true, dots: 1 })
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill * (1 + s.extraHits), 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      expect(hit(r, 'DOT').scaling).toBeCloseTo(s.dot + (eidolon >= 6 ? 0.15 : 0), 12)
    })
  }

  it('the DoT-taken switch raises the DoT and not the direct hits', () => {
    const on = request(0, { taken: true, dots: 1 })
    const off = request(0, { taken: false, dots: 1 })
    expect(rate(hit(on, 'DOT'))).toBeGreaterThan(rate(hit(off, 'DOT')))
    expect(rate(hit(on, 'ULT'))).toBeCloseTo(rate(hit(off, 'ULT')), 9)
  })
})

const sampo = (eidolon: number): MemberSetup => ({
  key: 'sa',
  kit: Sampo,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(eidolon), build },
  equipment: {
    lightCone: EyesOfThePrey,
    sets: [{ module: PrisonerInDeepConfinement, pieces: 4 }, { module: RevelryByTheSea, pieces: 2 }],
  },
})

describe('Sampo through the real kernel', () => {
  for (const eidolon of [0, 4, 6]) {
    it(`E${eidolon}: Skill, the Ultimate, then the enemy's turn`, () => {
      const battle = new Battle({ members: [sampo(eidolon)], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel })
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      const instance = battle.member('sa').instance
      const after = (run: () => void) => {
        const before = dealt.length
        run()
        return dealt.slice(before).filter((d) => d.ability !== 'BREAK').reduce((sum, d) => sum + d.damage, 0)
      }
      const s = sampoScalings(eidolon)
      const hits = 1 + s.extraHits
      const dot = s.dot + (eidolon >= 6 ? 0.15 : 0)

      const clean: State = { taken: false, dots: 0 }
      const shorn: State = { taken: false, dots: 1 }
      // E4: of the 5 (E1 and up: 6) hits on one enemy, those that land on 5 stacks each rupture.
      const ruptures = eidolon >= 4 ? hits - 5 : 0
      const skill = after(() => instance.actions.skill!.use())
      const expected = rate(hit(request(eidolon, clean), 'SKILL')) * s.skill * hits
        + ruptures * rate(hit(request(eidolon, shorn), 'DOT')) * dot * 5 * 0.08
      expect(skill).toBeCloseTo(expected, 5)

      battle.party.setEnergy('sa', 120)
      const ult = after(() => instance.actions.ultimate!.use())
      expect(ult).toBeCloseTo(rate(hit(request(eidolon, shorn), 'ULT')) * s.ult, 5)

      const tick = after(() => battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 } as TurnInfo))
      expect(tick).toBeCloseTo(rate(hit(request(eidolon, { taken: true, dots: 1 }), 'DOT')) * dot * 5, 5)
    })
  }

  it('his standard build loads, meets 133.34 SPD, and prices', () => {
    const file = loadStandardBuild('1108', 0)
    const { build: resolved, report } = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(report.spd).toBeDefined()
    expect(kernel.basicStats(unit(0), resolved).SPD).toBeGreaterThanOrEqual(133.34)
    expect(hit(request(0, { taken: false, dots: 1 }, resolved), 'DOT').damage).toBeGreaterThan(0)
  })
})

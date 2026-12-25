import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { FirmamentFrontlineGlamoth } from '../../equipment/firmamentFrontlineGlamoth'
import { ScholarLostInErudition } from '../../equipment/scholarLostInErudition'
import { TodayIsAnotherPeacefulDay } from '../../equipment/todayIsAnotherPeacefulDay'
import { Serval, servalScalings } from '../../kits/serval'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import { EXTRA_ABILITY, type DamageRequest, type KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Serval through the real kernel: every hit the kit deals is priced as Fribbels prices it for the state it is dealt in. */
const build: KernelBuild = {
  relicSet1: Sets.ScholarLostInErudition,
  relicSet2: Sets.ScholarLostInErudition,
  ornamentSet: Sets.FirmamentFrontlineGlamoth,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 10, [Stats.CD]: 12 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1103', lightConeId: '21034', eidolon, superimposition: 1 })

const request = (eidolon: number, shocked: boolean, afterUlt = false): DamageRequest => ({
  attacker: { ...unit(eidolon), characterConditionals: { targetShocked: shocked, enemyDefeatedBuff: false } },
  teammates: [],
  build,
  setConditionals: { 'Scholar Lost in Erudition': afterUlt },
  extraHits: [{ id: 'serval.talent', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }],
  enemy: { count: 1, level: profile.level, maxToughness: 10_000, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string, index = 0) => kernel.actionDamage(r).hits[ability]![index]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!

describe('Serval: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 3, 5]) {
    it(`E${eidolon}: BASIC, SKILL, ULT, the Talent and the Shock`, () => {
      const s = servalScalings(eidolon)
      const r = request(eidolon, true)
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skillMain, 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      expect(hit(r, 'BASIC', 1).scaling).toBeCloseTo(s.talent, 12)
      expect(hit(r, 'DOT').scaling).toBeCloseTo(s.dot, 12)
    })
  }

  it('our Talent hit is priced as Fribbels prices its own, E6 Boost included', () => {
    for (const eidolon of [0, 6]) {
      const r = request(eidolon, true)
      expect(rate(hit(r, EXTRA_ABILITY))).toBeCloseTo(rate(hit(r, 'BASIC', 1)), 6)
    }
    expect(rate(hit(request(6, true), EXTRA_ABILITY))).toBeGreaterThan(rate(hit(request(6, false), EXTRA_ABILITY)))
  })
})

const serval = (eidolon: number): MemberSetup => ({
  key: 'se',
  kit: Serval,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(eidolon), build },
  equipment: { lightCone: TodayIsAnotherPeacefulDay, sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: FirmamentFrontlineGlamoth, pieces: 2 }] },
})

describe('Serval through the real kernel', () => {
  for (const eidolon of [0, 6]) {
    it(`E${eidolon}: Skill, Talent, Shock tick and Ultimate`, () => {
      const battle = new Battle({ members: [serval(eidolon)], policy: [], profile: { ...profile, toughness: 10_000 }, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel })
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      const after = (run: () => void) => {
        const before = dealt.length
        run()
        return Object.fromEntries(dealt.slice(before).map((d) => [d.ability, d.damage]))
      }
      const s = servalScalings(eidolon)
      const actions = battle.member('se').instance.actions

      const skill = after(() => actions.skill!.use())
      expect(skill.SKILL).toBeCloseTo(rate(hit(request(eidolon, false), 'SKILL')) * s.skillMain, 4)
      expect(skill[EXTRA_ABILITY]).toBeCloseTo(rate(hit(request(eidolon, true), EXTRA_ABILITY)) * s.talent, 4)

      const tick = after(() => battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 } as TurnInfo))
      expect(tick.DOT).toBeCloseTo(rate(hit(request(eidolon, true), 'DOT')) * s.dot, 4)

      battle.party.setEnergy('se', 100)
      const ult = after(() => actions.ultimate!.use())
      expect(ult.ULT).toBeCloseTo(rate(hit(request(eidolon, true), 'ULT')) * s.ult, 4)
      expect(ult[EXTRA_ABILITY]).toBeCloseTo(rate(hit(request(eidolon, true, true), EXTRA_ABILITY)) * s.talent, 4)
    })
  }

  it('the shipped standard build loads and prices', () => {
    const file = loadStandardBuild('1103', 0)
    expect(file.name).toBe('Serval')
    const stats = kernel.basicStats({ characterId: '1103', lightConeId: '21034', eidolon: 0, superimposition: 1 }, resolveStandardBuild(file).build)
    expect(stats.SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
  })
})

import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { FirmamentFrontlineGlamoth } from '../../equipment/firmamentFrontlineGlamoth'
import { ScholarLostInErudition } from '../../equipment/scholarLostInErudition'
import { TheMolesWelcomeYou } from '../../equipment/theMolesWelcomeYou'
import { Hook, hookScalings } from '../../kits/hook'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Hook and The Moles Welcome You through the real kernel. */
const build: KernelBuild = {
  relicSet1: Sets.ScholarLostInErudition,
  relicSet2: Sets.ScholarLostInErudition,
  ornamentSet: Sets.FirmamentFrontlineGlamoth,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.CR]: 10, [Stats.CD]: 12 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1109', lightConeId: '21005', eidolon, superimposition: 1 })

interface State {
  burned?: boolean
  enhanced?: boolean
  stacks?: number
  afterUlt?: boolean
}
const request = (eidolon: number, state: State = {}): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: { targetBurned: state.burned ?? false, enhancedSkill: state.enhanced ?? false },
    lightConeConditionals: { atkBuffStacks: state.stacks ?? 0 },
  },
  teammates: [],
  build,
  setConditionals: { 'Scholar Lost in Erudition': state.afterUlt ?? false },
  enemy: { count: 1, level: profile.level, maxToughness: 10_000, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string, index = 0) => kernel.actionDamage(r).hits[ability]![index]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!

describe('Hook: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 3, 5]) {
    it(`E${eidolon}: every ability, the Burn and the Talent's hit`, () => {
      const s = hookScalings(eidolon)
      const r = request(eidolon, { burned: true })
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(request(eidolon, { burned: true, enhanced: true }), 'SKILL').scaling).toBeCloseTo(s.enhancedMain, 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      expect(hit(r, 'DOT').scaling).toBeCloseTo(s.dot, 12)
      for (const ability of ['BASIC', 'SKILL', 'ULT']) expect(hit(r, ability, 1).scaling).toBeCloseTo(s.talent, 12)
      expect(kernel.actionDamage(request(eidolon)).hits.BASIC).toHaveLength(1)
    })
  }

  it('E1 boosts the Enhanced Skill alone; E6 boosts hits on a Burned enemy', () => {
    const skill = (e: number, state: State) => rate(hit(request(e, state), 'SKILL'))
    expect(skill(1, { enhanced: true })).toBeGreaterThan(skill(0, { enhanced: true }))
    expect(skill(1, {})).toBeCloseTo(skill(0, {}), 6)
    expect(rate(hit(request(6, { burned: true }), 'BASIC'))).toBeGreaterThan(rate(hit(request(5, { burned: true }), 'BASIC')))
    expect(rate(hit(request(6), 'BASIC'))).toBeCloseTo(rate(hit(request(5), 'BASIC')), 6)
  })
})

describe('The Moles Welcome You on the real kernel', () => {
  it('each stack is the same step of ATK, and 3 stacks is Fribbels\' default', () => {
    const skill = (stacks: number) => hit(request(0, { stacks }), 'SKILL').damage
    const step = skill(1) - skill(0)
    expect(step).toBeGreaterThan(0)
    expect(skill(2) - skill(0)).toBeCloseTo(2 * step, 6)
    expect(skill(3) - skill(0)).toBeCloseTo(3 * step, 6)
    const byDefault = request(0)
    delete byDefault.attacker.lightConeConditionals
    expect(hit(byDefault, 'SKILL').damage).toBeCloseTo(skill(3), 6)
  })
})

const hook = (eidolon: number): MemberSetup => ({
  key: 'hk',
  kit: Hook,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(eidolon), build },
  equipment: { lightCone: TheMolesWelcomeYou, sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: FirmamentFrontlineGlamoth, pieces: 2 }] },
})

describe('Hook through the real kernel', () => {
  for (const eidolon of [0, 6]) {
    it(`E${eidolon}: Skill, Burn tick, Basic ATK, Ultimate and Enhanced Skill`, () => {
      const battle = new Battle({ members: [hook(eidolon)], policy: [], profile: { ...profile, toughness: 10_000 }, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel })
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      const after = (run: () => void) => {
        const before = dealt.length
        run()
        const sums: Record<string, number> = {}
        for (const d of dealt.slice(before)) sums[d.ability] = (sums[d.ability] ?? 0) + d.damage
        return sums
      }
      const s = hookScalings(eidolon)
      const actions = battle.member('hk').instance.actions
      /** The first hit and the Talent's, at this state. */
      const both = (ability: string, main: number, state: State) =>
        rate(hit(request(eidolon, state), ability)) * main + rate(hit(request(eidolon, state), ability, 1)) * s.talent

      const skill = after(() => actions.skill!.use())
      expect(skill.SKILL).toBeCloseTo(rate(hit(request(eidolon), 'SKILL')) * s.skill, 3)

      const tick = after(() => battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 } as TurnInfo))
      expect(tick.DOT).toBeCloseTo(rate(hit(request(eidolon, { burned: true, stacks: 1 }), 'DOT')) * s.dot, 3)

      const basic = after(() => actions.basic!.use())
      expect(basic.BASIC).toBeCloseTo(both('BASIC', s.basic, { burned: true, stacks: 1 }), 3)

      battle.party.setEnergy('hk', 120)
      const ult = after(() => actions.ultimate!.use())
      expect(ult.ULT).toBeCloseTo(both('ULT', s.ult, { burned: true, stacks: 2 }), 3)

      const enhanced = after(() => actions.skill!.use())
      expect(enhanced.SKILL).toBeCloseTo(both('SKILL', s.enhancedMain, { burned: true, enhanced: true, stacks: 3, afterUlt: true }), 3)
    })
  }

  it('the shipped standard build loads and prices', () => {
    const file = loadStandardBuild('1109', 0)
    expect(file.name).toBe('Hook')
    // The SPD rolls are solved at load (K32), so the resolver needs the probe.
    const resolved = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(resolved.report.spdSolved).toMatchObject({ reachable: true })
    const stats = kernel.basicStats(unit(0), resolved.build)
    expect(stats.SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
  })
})

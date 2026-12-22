import { describe, expect, it } from 'vitest'
import { IMPRISONED } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { LightConeModule } from './equipment'
import { PastSelfInTheMirror } from './pastSelfInTheMirror'
import { PlanetaryRendezvous } from './planetaryRendezvous'
import { battleOf, memberOf, noCone, scriptedKit } from './setTestKit'
import { WastelanderOfBanditryDesert } from './wastelanderOfBanditryDesert'

function setup(cone: LightConeModule, options: { be?: number, superimposition?: number, wearers?: number, energyRegen?: number } = {}) {
  const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], ULT: [{ damage: 1, scaling: 1 }] }, { ...ZERO_STATS, BE: options.be ?? 1 }) }
  const member = (key: string, wears: boolean): MemberSetup => {
    const m = memberOf(key, scriptedKit(key, [], 100), undefined, { energyRegen: options.energyRegen ?? 0 })
    if (!wears) return { ...m, equipment: { lightCone: noCone, sets: [] } }
    return {
      ...m,
      kernel: { ...m.kernel, unit: { ...m.kernel.unit, lightConeId: cone.id, superimposition: options.superimposition ?? 1 } },
      equipment: { lightCone: cone, sets: [] },
    }
  }
  const battle = battleOf([member('w', true), member('a', (options.wearers ?? 1) > 1)], [], kernel, {
    start: { energy: 0, skillPoints: 3, techniques: false },
  })
  const instance = battle.member('w').equipmentInstances[0]!
  const use = (who: string, what: 'basic' | 'ultimate') => battle.member(who).instance.actions[what]!.use()
  const enemy = battle.primary
  const attacker = () => instance.attackerState!(enemy).lightConeConditionals!
  const mate = () => instance.teammateState!(battle.member('a'), enemy).lightConeConditionals!
  const tick = (unit: string, serial: number, phase: 'turnStart' | 'turnEnd') =>
    battle.timeline.modifiers.tick({ unit, serial, index: serial, at: 0, cycle: 1 }, phase)
  return { battle, use, attacker, mate, tick }
}

describe('Past Self in Mirror (23019)', () => {
  it('the Ultimate gives every ally the DMG buff, for 3 of their own turn ends', () => {
    const t = setup(PastSelfInTheMirror)
    expect(t.attacker().postUltDmgBuff).toBe(false)
    expect(t.mate().postUltDmgBuff).toBe(false)
    t.use('w', 'basic')
    expect(t.mate().postUltDmgBuff).toBe(false)
    t.use('w', 'ultimate')
    expect(t.attacker().postUltDmgBuff).toBe(true)
    expect(t.mate().postUltDmgBuff).toBe(true)
    t.tick('a', 1, 'turnStart')
    for (const serial of [2, 3]) t.tick('a', serial, 'turnEnd')
    expect(t.mate().postUltDmgBuff).toBe(true)
    t.tick('a', 4, 'turnEnd')
    expect(t.mate().postUltDmgBuff).toBe(false)
    expect(t.attacker().postUltDmgBuff).toBe(true)
  })

  it('a teammate\'s Ultimate gives nothing', () => {
    const t = setup(PastSelfInTheMirror)
    t.use('a', 'ultimate')
    expect(t.mate().postUltDmgBuff).toBe(false)
  })

  it('1 Skill Point after the Ultimate from 150% Break Effect', () => {
    for (const [be, points] of [[1.49, 3], [1.5, 4], [2, 4]] as const) {
      const t = setup(PastSelfInTheMirror, { be })
      t.use('w', 'ultimate')
      expect(t.battle.skillPoints, `BE ${be}`).toBe(points)
    }
  })

  it('a flat 10 to 20 energy to every ally at battle start, once however many wear it', () => {
    for (const [superimposition, energy, wearers] of [[1, 10, 1], [5, 20, 1], [3, 15, 2]] as const) {
      const t = setup(PastSelfInTheMirror, { superimposition, wearers, energyRegen: 0.5 })
      t.battle.timeline.bus.emit('battleStart', { at: 0 })
      expect(t.battle.party.get('w').energy).toBe(energy)
      expect(t.battle.party.get('a').energy).toBe(energy)
    }
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => setup(PastSelfInTheMirror, { superimposition: 6 })).toThrow(/superimposition/)
  })
})

describe('Planetary Rendezvous (21011)', () => {
  it('is on for the wearer and teammates, and off once the wearer is down', () => {
    const t = setup(PlanetaryRendezvous)
    expect(t.attacker().alliesSameElement).toBe(true)
    expect(t.mate().alliesSameElement).toBe(true)
    t.battle.party.takeDamage('w', 1e15, t.battle.primary)
    expect(t.attacker().alliesSameElement).toBe(false)
    expect(t.mate().alliesSameElement).toBe(false)
  })
})

describe('Wastelander of Banditry Desert (112)', () => {
  const state = (pieces: 2 | 4) => {
    const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }] }) }
    const battle = battleOf([memberOf('w', scriptedKit('w'), { module: WastelanderOfBanditryDesert, pieces })], [], kernel)
    const enemy = battle.primary
    const read = () => battle.member('w').equipmentInstances[1]!.attackerState?.(enemy).setConditionals?.['Wastelander of Banditry Desert']
    return { battle, enemy, read }
  }

  it('is off without a debuff, 1 with one, 2 while Imprisoned', () => {
    const t = state(4)
    expect(t.read()).toBe(0)
    t.battle.applyDebuff({ id: 'x', target: t.enemy, source: 'w' })
    expect(t.read()).toBe(1)
    t.battle.timeline.modifiers.remove(t.enemy, 'x')
    t.battle.imprison(t.enemy, 'w', 0, false)
    expect(t.read()).toBe(2)
    t.battle.timeline.modifiers.remove(t.enemy, IMPRISONED)
    expect(t.read()).toBe(0)
  })

  it('has nothing live at 2 pieces', () => {
    const t = state(2)
    expect(t.read()).toBeUndefined()
  })
})
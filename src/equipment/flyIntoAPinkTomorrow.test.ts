import { describe, expect, it } from 'vitest'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { TrailblazerRemembrance } from '../kits/trailblazerRemembrance'
import { FlyIntoAPinkTomorrow } from './flyIntoAPinkTomorrow'
import { battleOf, idle, memberOf, scriptedKit, watch } from './setTestKit'

/** The wearer has the light cone in place of the test's plain one. */
function setup(wearerId = '8007', superimposition = 1) {
  const tb = memberOf('tb', TrailblazerRemembrance)
  tb.kernel.unit.characterId = wearerId
  tb.kernel.unit.superimposition = superimposition
  tb.equipment = { lightCone: FlyIntoAPinkTomorrow, sets: [] }
  const other = memberOf('a', scriptedKit('a'))
  // The Joint ATK names the second Basic ATK hit.
  const hit = { damage: 1000, scaling: 1 }
  const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [hit, hit], ULT: [hit], MEMO_SKILL: [hit] }) }
  const battle = battleOf([tb, other], [idle('tb'), idle('a')], kernel)
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
  const cone = battle.member('tb').equipmentInstances[0]!
  const kit = battle.member('tb').instance
  return {
    battle,
    kit,
    state: () => cone.attackerState!(battle.primary),
    own: () => cone.attackerState!(battle.primary).lightConeConditionals,
    team: () => cone.teammateState!(battle.member('a'), battle.primary).lightConeConditionals,
  }
}

describe('Fly Into a Pink Tomorrow (22006)', () => {
  it('shares its DMG Boost with the team while the Trailblazer stands', () => {
    const s = setup()
    expect(s.team()).toEqual({ dmgBoost: true })
    s.battle.party.consumeHp('tb', 1, 'tb')
    expect(s.team()).toEqual({ dmgBoost: true })
  })

  it('gives nothing on anyone else', () => {
    const s = setup('1001')
    expect(s.team()).toEqual({ dmgBoost: false })
    s.kit.actions.ultimate!.use()
    const seen = watch(s.battle, 'tb', () => s.own()!.enhancedBasicBoost)
    s.kit.actions.basic!.use()
    expect(seen.every((v) => v === false)).toBe(true)
  })

  it.each([[1, 0.6], [5, 1.0]])('supplies Mem\'s half of the Enhanced Basic ATK at S%i', (superimposition, value) => {
    const t = setup('8007', superimposition)
    const seen = watch(t.battle, 'tb', () => t.state().injectedBuffs)
    t.battle.party.setEnergy('tb', 160)
    t.kit.actions.ultimate!.use()
    expect(seen.splice(0).every((b) => b === undefined)).toBe(true)
    t.kit.actions.basic!.use()
    expect(seen[0]).toEqual([expect.objectContaining({ stat: 'DMG_PERCENT', value, target: 'selfAndMemosprite', damageType: 'MEMO' })])
  })

  it('boosts the Enhanced Basic ATK and no other attack', () => {
    const s = setup()
    const seen = watch(s.battle, 'tb', () => s.own()!.enhancedBasicBoost)
    s.kit.actions.basic!.use()
    expect(seen.splice(0).every((v) => v === false)).toBe(true)
    s.battle.party.setEnergy('tb', 160)
    s.kit.actions.ultimate!.use()
    expect(seen.splice(0).every((v) => v === false)).toBe(true)
    s.kit.actions.basic!.use() // Enhanced: Epic and Mem
    const enhanced = seen.splice(0)
    expect(s.own()).not.toHaveProperty('injectedBuffs')
    expect(enhanced.length).toBeGreaterThan(0)
    expect(enhanced.every((v) => v === true)).toBe(true)
    expect(s.own()).toEqual({ enhancedBasicBoost: false })
    s.kit.actions.basic!.use()
    expect(seen.every((v) => v === false)).toBe(true)
  })
})

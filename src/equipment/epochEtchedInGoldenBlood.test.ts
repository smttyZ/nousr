import { describe, expect, it } from 'vitest'
import type { Battle, MemberSetup } from '../battle/battle'
import { Cerydra } from '../kits/cerydra'
import { EPOCH_ID, EpochEtchedInGoldenBlood, epochModifierId } from './epochEtchedInGoldenBlood'
import { battleOf, idle, memberOf, policyOf, recordingKernel, scriptedKit, type Step, watch } from './setTestKit'

const buffAlly = (...targets: string[]): Step['effect'] => (battle: Battle, self: string) => {
  for (const target of targets) battle.timeline.modifiers.apply({ id: `test.buff.${target}`, target, source: self })
}

const withCone = (m: MemberSetup): MemberSetup => ({ ...m, equipment: { lightCone: EpochEtchedInGoldenBlood, sets: [] } })

function setup(script: Step[]) {
  const wearer = withCone(memberOf('w', scriptedKit('w', script), undefined, { baseSpd: 100 }))
  const members = [wearer, memberOf('a', scriptedKit('a'), undefined, { baseSpd: 90 }), memberOf('b', scriptedKit('b'), undefined, { baseSpd: 80 })]
  const policy = [...policyOf('w', script), idle('a'), idle('b')]
  const battle = battleOf(members, policy, recordingKernel().kernel, { start: { energy: 0, skillPoints: 2, techniques: false }, cycles: 4 })
  const cone = battle.member('w').equipmentInstances[0]!
  const buffed = (key: string) => cone.teammateState!(battle.member(key), battle.primary).lightConeConditionals!.skillDmgBoost
  const use = (who: string, what: 'basic' | 'skill' | 'ultimate') => battle.member(who).instance.actions[what]!.use()
  return { battle, buffed, use }
}

describe('Epoch Etched in Golden Blood: Skill DMG', () => {
  it('has the light cone id of the game', () => {
    expect(EpochEtchedInGoldenBlood.id).toBe(EPOCH_ID)
    expect(EPOCH_ID).toBe('23048')
  })

  it('the wearer Skill on one ally buffs that ally only', () => {
    const t = setup([{ use: 'skill', effect: buffAlly('a'), attack: false }])
    t.use('w', 'skill')
    expect(t.buffed('a')).toBe(true)
    expect(t.buffed('b')).toBe(false)
  })

  it('gives nothing for a Skill with no ally target, on itself, or for a Basic ATK', () => {
    const t = setup([
      { use: 'skill', attack: false },
      { use: 'skill', effect: buffAlly('w'), attack: false },
      { use: 'basic', effect: buffAlly('a') },
    ])
    t.use('w', 'skill')
    t.use('w', 'skill')
    t.use('w', 'basic')
    expect(t.buffed('a')).toBe(false)
    expect(t.buffed('b')).toBe(false)
  })

  it('refuses a Skill that buffs two allies', () => {
    const t = setup([{ use: 'skill', effect: buffAlly('a', 'b'), attack: false }])
    expect(() => t.use('w', 'skill')).toThrow(/one ally target/)
  })

  it('lasts 3 turns of the target, counted at the end of each', () => {
    const t = setup([{ use: 'skill', effect: buffAlly('a'), attack: false }])
    const seen = watch(t.battle, 'a', () => t.battle.timeline.modifiers.has('a', epochModifierId('w')))
    t.battle.run()
    // The wearer (100 SPD) acts first, so the buff is on for a's next 3 turns and gone for the 4th.
    expect(seen.slice(0, 4)).toEqual([true, true, true, false])
  })
})

describe('Epoch Etched in Golden Blood: Skill Point', () => {
  it('returns 1 after an Ultimate that attacks, not after one that does not or after a Basic ATK', () => {
    const t = setup([{ use: 'ultimate' }, { use: 'ultimate', attack: false }, { use: 'basic' }])
    t.use('w', 'ultimate')
    expect(t.battle.skillPoints).toBe(3)
    t.use('w', 'ultimate')
    expect(t.battle.skillPoints).toBe(3)
    t.use('w', 'basic')
    expect(t.battle.skillPoints).toBe(3)
  })

  it('a teammate Ultimate returns nothing', () => {
    const t = setup([])
    t.use('a', 'ultimate')
    expect(t.battle.skillPoints).toBe(2)
  })
})

describe('with Cerydra wearing it', () => {
  it('her Skill buffs its target; on herself it buffs nobody; her Ultimate returns a Skill Point', () => {
    for (const [target, on] of [['a', true], ['w', false]] as const) {
      const wearer = withCone(memberOf('w', Cerydra, undefined, { baseSpd: 100 }))
      const battle = battleOf([wearer, memberOf('a', scriptedKit('a'))], [idle('w'), idle('a')], recordingKernel().kernel, {
        start: { energy: 0, skillPoints: 2, techniques: false },
      })
      battle.member('w').instance.actions.skill!.use(target)
      expect(battle.timeline.modifiers.has('a', epochModifierId('w'))).toBe(on)
      battle.party.setEnergy('w', 130)
      battle.member('w').instance.actions.ultimate!.use()
      expect(battle.skillPoints).toBe(2)
    }
  })
})

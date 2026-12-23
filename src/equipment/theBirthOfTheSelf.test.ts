import { describe, expect, it } from 'vitest'
import type { Kit } from '../kits/kit'
import { battleOf, idle, memberOf, profile, recordingKernel, scriptedKit } from './setTestKit'
import { TheBirthOfTheSelf } from './theBirthOfTheSelf'

function setup(path: Kit['path'] = 'Erudition', hp: number | 'none' = 10_000) {
  const kit = { ...scriptedKit('w'), path }
  const member = { ...memberOf('w', kit), equipment: { lightCone: TheBirthOfTheSelf, sets: [] } }
  const battle = battleOf([member], [idle('w')], recordingKernel().kernel, { profile: { ...profile, hp: hp === 'none' ? undefined : hp }, enemyCount: 3 })
  const instance = battle.member('w').equipmentInstances[0]!
  const conditionals = (enemy = battle.primary) => instance.attackerState?.(enemy).lightConeConditionals
  return { battle, conditionals }
}

describe('The Birth of the Self (21006)', () => {
  it('turns the second Follow-Up bonus on at 50% HP or less, per enemy', () => {
    const t = setup()
    const [first, second] = t.battle.enemies.ids
    t.battle.enemies.takeDamage(first!, 4999)
    expect(t.conditionals(first)).toEqual({ enemyHp50FuaBuff: false })
    t.battle.enemies.takeDamage(first!, 1)
    expect(t.conditionals(first)).toEqual({ enemyHp50FuaBuff: true })
    expect(t.conditionals(second)).toEqual({ enemyHp50FuaBuff: false })
  })

  it('refuses an enemy profile without HP', () => {
    expect(() => setup('Erudition', 'none').conditionals()).toThrow(/hp/)
  })

  it('does nothing for a wearer of another Path, HP or not', () => {
    expect(setup('Hunt').conditionals()).toBeUndefined()
    expect(setup('Hunt', 'none').conditionals()).toBeUndefined()
  })
})

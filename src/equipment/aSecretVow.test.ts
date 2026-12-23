import { describe, expect, it } from 'vitest'
import { Ally, field, profile, type FieldOptions } from '../kits/yanqingBatchTestKit'
import type { Kit } from '../kits/kit'
import { ASecretVow } from './aSecretVow'
import { BelobogOfTheArchitects } from './belobogOfTheArchitects'

function setup(options: FieldOptions = {}, path: Kit['path'] = 'Destruction') {
  return field([{ key: 'w', kit: { ...Ally, path }, equipment: { lightCone: ASecretVow, sets: [] } }], options)
}
const state = (t: ReturnType<typeof setup>) => t.battle.member('w').equipmentInstances[0]!.attackerState?.('enemy1').lightConeConditionals

describe('A Secret Vow', () => {
  it('counts enemies with no HP in the profile as full', () => {
    const t = setup()
    expect(state(t)).toEqual({ enemyHpHigherDmgBoost: true })
    t.battle.party.consumeHp('w', 500)
    expect(state(t)).toEqual({ enemyHpHigherDmgBoost: true })
  })

  it('is on while the enemy\'s HP share is at least the wearer\'s', () => {
    const t = setup({ profile: { ...profile, hp: 10_000 } })
    t.battle.enemies.takeDamage('enemy1', 5000)
    expect(state(t)).toEqual({ enemyHpHigherDmgBoost: false })
    t.battle.party.consumeHp('w', 500)
    expect(state(t)).toEqual({ enemyHpHigherDmgBoost: true })
    t.battle.enemies.takeDamage('enemy1', 1)
    expect(state(t)).toEqual({ enemyHpHigherDmgBoost: false })
  })

  it('does nothing for another Path', () => {
    expect(state(setup({}, 'Hunt'))).toBeUndefined()
  })
})

describe('Belobog of the Architects', () => {
  it('is the ornament 304 under the name Fribbels uses, with nothing to supply', () => {
    expect(BelobogOfTheArchitects).toMatchObject({ kind: 'set', type: 'ornament', name: 'Belobog of the Architects', setId: '304' })
    const t = setup()
    expect(BelobogOfTheArchitects.create(t.battle, t.battle.member('w'), 2)).toEqual({})
  })
})

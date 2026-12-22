import { describe, expect, it } from 'vitest'
import { createRegistry } from './equipment'
import { RevelryByTheSea } from './revelryByTheSea'

/** Fribbels reads the ATK thresholds itself; the module only has to resolve. The kernel test checks the DoT numbers. */
describe('Revelry by the Sea', () => {
  it('is ornament set 322, found by name and by the game id', () => {
    const registry = createRegistry([RevelryByTheSea])
    expect(RevelryByTheSea).toMatchObject({ kind: 'set', type: 'ornament', name: 'Revelry by the Sea', setId: '322' })
    expect([registry.setsByName.get('Revelry by the Sea'), registry.setsById.get('322')]).toEqual([RevelryByTheSea, RevelryByTheSea])
  })

  it('supplies no conditionals', () => {
    const instance = RevelryByTheSea.create(undefined as never, undefined as never, 2)
    expect([instance.attackerState, instance.teammateState]).toEqual([undefined, undefined])
  })
})

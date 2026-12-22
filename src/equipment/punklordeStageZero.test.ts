import { describe, expect, it } from 'vitest'
import { createRegistry, resolveEquipment, setWithoutBehaviour } from './equipment'
import { PunklordeStageZero } from './punklordeStageZero'
import { noBuild, noCone } from './setTestKit'

describe('Punklorde Stage Zero', () => {
  it('is an ornament set known by Fribbels name and game id', () => {
    expect(PunklordeStageZero).toMatchObject({ kind: 'set', type: 'ornament', name: 'Punklorde Stage Zero', setId: '325' })
  })

  it('resolves for any wearer', () => {
    const relics = setWithoutBehaviour({ type: 'relic', name: 'r', reason: 'test' })
    const registry = createRegistry([noCone, relics, PunklordeStageZero])
    for (const characterId of ['1505', '1502']) {
      const equipment = resolveEquipment(
        { characterId, lightConeId: 'x', eidolon: 0, superimposition: 1 },
        { ...noBuild, relicSet1: 'r', relicSet2: 'r', ornamentSet: 'Punklorde Stage Zero' },
        registry,
      )
      expect(equipment.sets.map((s) => [s.module.name, s.pieces])).toEqual([['r', 4], ['Punklorde Stage Zero', 2]])
    }
  })
})

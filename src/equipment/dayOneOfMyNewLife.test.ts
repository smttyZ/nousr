import { describe, expect, it } from 'vitest'
import { Ally, field } from '../kits/yanqingBatchTestKit'
import type { Kit } from '../kits/kit'
import { DayOneOfMyNewLife } from './dayOneOfMyNewLife'

const knight: Kit = { ...Ally, path: 'Preservation' }
const worn = { lightCone: DayOneOfMyNewLife, sets: [] }

describe('Day One of My New Life', () => {
  it('lowers every ally\'s damage taken by its superimposition', () => {
    for (const [superimposition, value] of [[1, 0.08], [5, 0.12]] as const) {
      const t = field([{ key: 'p', kit: knight, superimposition, equipment: worn }, { key: 'a', kit: Ally }])
      expect(t.battle.party.damageTakenMultiplier('p')).toBeCloseTo(1 - value, 9)
      expect(t.battle.party.damageTakenMultiplier('a')).toBeCloseTo(1 - value, 9)
    }
  })

  it('two do not stack: the higher counts, and the other stays when its wearer is downed', () => {
    const t = field([
      { key: 'high', kit: knight, superimposition: 5, equipment: worn },
      { key: 'low', kit: knight, superimposition: 1, equipment: worn },
    ])
    expect(t.battle.party.damageTakenMultiplier('low')).toBeCloseTo(0.88, 9)
    t.battle.party.takeDamage('high', 1e9, 'enemy1')
    expect(t.battle.party.damageTakenMultiplier('low')).toBeCloseTo(0.92, 9)
    t.battle.party.takeDamage('low', 1e9, 'enemy1')
  })

  it('ends when the only wearer is downed', () => {
    const t = field([{ key: 'p', kit: knight, equipment: worn }, { key: 'a', kit: Ally }])
    t.battle.party.takeDamage('p', 1e9, 'enemy1')
    expect(t.battle.party.damageTakenMultiplier('a')).toBe(1)
  })

  it('reaches a memosprite that appears', () => {
    const t = field([{ key: 'p', kit: knight, equipment: worn }])
    t.battle.addMemosprite({ id: 'sprite', owner: 'p', name: 'Sprite', maxHp: 100, def: 0, baseAggro: 1, position: 0.5, takeTurn: () => {} } as never)
    expect(t.battle.party.damageTakenMultiplier('sprite')).toBeCloseTo(0.92, 9)
  })

  it('does nothing for another Path', () => {
    const t = field([{ key: 'h', kit: Ally, equipment: worn }])
    expect(t.battle.party.damageTakenMultiplier('h')).toBe(1)
  })
})

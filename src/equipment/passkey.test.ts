import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { Passkey } from './passkey'

function setup(superimposition = 1) {
  const t = wearing(Passkey, { path: 'Erudition', superimposition, maxEnergy: 100, mates: ['a'] })
  return { ...t, energy: () => t.battle.party.get('w').energy }
}

describe('Passkey (20013)', () => {
  it('8 Energy after the Skill, once until a turn ends', () => {
    const t = setup()
    const start = t.energy()
    t.act('skill')
    expect(t.energy() - start).toBeCloseTo(8)
    t.act('skill')
    expect(t.energy() - start).toBeCloseTo(8)
    t.endTurn('a')
    t.act('skill')
    expect(t.energy() - start).toBeCloseTo(16)
  })

  it('12 at S5; nothing for a Basic ATK or a teammate\'s Skill', () => {
    const t = setup(5)
    const start = t.energy()
    t.act('basic')
    t.act('skill', 'a')
    expect(t.energy()).toBe(start)
    t.act('skill')
    expect(t.energy() - start).toBeCloseTo(12)
  })
})

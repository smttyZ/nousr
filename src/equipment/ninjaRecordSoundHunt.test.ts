import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { NinjaRecordSoundHunt } from './ninjaRecordSoundHunt'

const make = (superimposition = 1) => coneSetup(NinjaRecordSoundHunt, 'Destruction', { superimposition })
type T = ReturnType<typeof make>
const cd = (t: T) => t.attacker().injectedBuffs?.[0]?.value ?? 0
const attack = (t: T, amount: number, hits = 1) => {
  t.battle.party.takeDamage('w', amount, t.enemy)
  t.battle.timeline.bus.emit('allyHit', { unit: 'w', enemy: t.enemy, attack: 'strike', hits, damage: amount })
}

describe('Ninja Record: Sound Hunt (22003)', () => {
  it.each([[1, 0.18], [5, 0.36]])('S%i: HP consumed gives %f CRIT DMG, Fribbels\' switch off', (s, value) => {
    const t = make(s)
    expect(t.attacker()).toEqual({ lightConeConditionals: { cdBuff: false } })
    t.battle.party.consumeHp('w', 100)
    expect(cd(t)).toBeCloseTo(value)
    expect(t.attacker().lightConeConditionals).toEqual({ cdBuff: false })
  })

  it('damage counts at the chance of being attacked, a heal in full, a teammate\'s HP not at all', () => {
    const t = make()
    attack(t, 100, 0.5)
    expect(cd(t)).toBeCloseTo(0.09)
    t.battle.party.heal('a', 10, 'w')
    t.battle.party.consumeHp('a', 100)
    expect(cd(t)).toBeCloseTo(0.09)
    t.battle.party.heal('w', 10, 'a')
    expect(cd(t)).toBeCloseTo(0.18)
  })

  it('an attack that takes no HP gives nothing', () => {
    const t = make()
    attack(t, 0)
    expect(cd(t)).toBe(0)
  })

  it('lasts 2 of the wearer\'s turns, not counting the turn of the trigger', () => {
    const t = make()
    t.turn('w', () => t.battle.party.consumeHp('w', 100))
    t.turn('w')
    expect(cd(t)).toBeCloseTo(0.18)
    t.turn('w')
    expect(cd(t)).toBe(0)
  })

  it('triggers once per turn: a second loss before the wearer\'s next turn does not renew it', () => {
    const t = make()
    t.battle.party.consumeHp('w', 100)
    t.turn('w', () => {
      t.battle.party.consumeHp('w', 100)
    })
    // Renewed in the new turn, so 2 more turns after this one.
    t.turn('w')
    expect(cd(t)).toBeCloseTo(0.18)

    const u = make()
    u.battle.party.consumeHp('w', 100)
    u.battle.party.consumeHp('w', 100)
    u.turn('w')
    u.turn('w')
    expect(cd(u)).toBe(0)
  })

  it('a second loss in the same turn does not renew it', () => {
    const t = make()
    t.battle.party.consumeHp('w', 100)
    t.turn('w', () => t.battle.party.consumeHp('w', 100))
    t.turn('w', () => {})
    t.turn('w')
    expect(cd(t)).toBe(0)
  })

  it('refuses a bad superimposition and does nothing on another Path', () => {
    expect(() => make(6)).toThrow(/superimposition must be 1 to 5/)
    expect(coneSetup(NinjaRecordSoundHunt, 'Hunt').instance()).toEqual({})
  })
})

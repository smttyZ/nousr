import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { FlamesAfar } from './flamesAfar'

const make = (superimposition = 1, ohb = 0) => coneSetup(FlamesAfar, 'Destruction', { superimposition, maxHp: 10_000, ohb })
type T = ReturnType<typeof make>
const dmg = (t: T) => t.attacker().injectedBuffs?.[0]?.value ?? 0
const hp = (t: T) => t.battle.party.get('w').hp
/** An enemy attack that takes `amount` from the wearer in expected HP, with `hits` expected hits. */
const hit = (t: T, amount: number, hits = 1) => {
  t.battle.party.takeDamage('w', amount, t.enemy)
  t.battle.timeline.bus.emit('allyHit', { unit: 'w', enemy: t.enemy, attack: 'strike', hits, damage: amount })
}

describe('Flames Afar (21038)', () => {
  it.each([[1, 0.25], [5, 0.5]])('S%i: more than 25%% of Max HP in one attack heals 15%% and gives %f DMG', (s, value) => {
    const t = make(s)
    expect(t.attacker().lightConeConditionals).toEqual({ dmgBuff: false })
    hit(t, 2500)
    expect(dmg(t)).toBe(0)
    hit(t, 2501)
    expect(dmg(t)).toBeCloseTo(value)
    expect(hp(t)).toBeCloseTo(10_000 - 5001 + 1500)
  })

  it('an uncertain attack: the threshold is on the loss if hit, the effect at that chance', () => {
    const t = make()
    hit(t, 1300, 0.5)
    expect(dmg(t)).toBeCloseTo(0.125)
    expect(hp(t)).toBeCloseTo(10_000 - 1300 + 750)
  })

  it('consuming more than 25% at once triggers; less, or two smaller ones, does not; the heal has Outgoing Healing', () => {
    const t = make(1, 0.2)
    t.battle.party.consumeHp('w', 2500)
    t.battle.party.consumeHp('w', 2500)
    expect(dmg(t)).toBe(0)
    t.battle.party.consumeHp('w', 2501)
    expect(dmg(t)).toBeCloseTo(0.25)
    expect(hp(t)).toBeCloseTo(10_000 - 7501 + 1800)
  })

  it('the DMG lasts 2 of the wearer\'s turns and it can trigger again after 3', () => {
    const t = make()
    hit(t, 3000)
    t.turn('w')
    expect(dmg(t)).toBeCloseTo(0.25)
    hit(t, 3000)
    t.turn('w')
    expect(dmg(t)).toBe(0)
    hit(t, 2600)
    expect(dmg(t)).toBe(0)
    t.turn('w')
    hit(t, 2600)
    expect(dmg(t)).toBeCloseTo(0.25)
  })

  it('the turn it is triggered in is not counted', () => {
    const t = make()
    t.turn('w', () => t.battle.party.consumeHp('w', 3000))
    t.turn('w')
    expect(dmg(t)).toBeCloseTo(0.25)
    t.turn('w')
    expect(dmg(t)).toBe(0)
  })

  it('refuses a bad superimposition and does nothing on another Path', () => {
    expect(() => make(6)).toThrow(/superimposition must be 1 to 5/)
    expect(coneSetup(FlamesAfar, 'Hunt').instance()).toEqual({})
  })
})

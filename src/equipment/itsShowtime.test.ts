import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { ItsShowtime } from './itsShowtime'

const make = () => coneSetup(ItsShowtime, 'Nihility')

describe("It's Showtime (21041)", () => {
  it('a stack per debuff the wearer inflicts, up to 3', () => {
    const t = make()
    expect(t.own('trickStacks')).toBe(0)
    t.debuff('x.one')
    expect(t.own('trickStacks')).toBe(1)
    t.debuff('x.one')
    expect(t.own('trickStacks')).toBe(2)
    t.debuff('x.two')
    t.debuff('x.three')
    expect(t.own('trickStacks')).toBe(3)
  })

  it('a teammate\'s debuff and a buff give none', () => {
    const t = make()
    t.debuff('x.theirs', { source: 'a' })
    t.battle.timeline.modifiers.apply({ id: 'x.buff', target: 'w', source: 'w' })
    t.battle.timeline.modifiers.apply({ id: 'x.mark', target: t.enemy, source: 'w' })
    expect(t.own('trickStacks')).toBe(0)
  })

  it('an uncertain application is an expected stack, a re-application counted by its own chance', () => {
    const t = make()
    t.debuff('x.one', { chance: 0.5 })
    expect(t.own('trickStacks')).toBeCloseTo(0.5)
    t.debuff('x.one', { chance: 0.5 })
    expect(t.own('trickStacks')).toBeCloseTo(1)
  })

  it('lasts 1 turn, counted at the end of the wearer\'s turn, not the one it was gained in', () => {
    const t = make()
    t.turn('w', () => t.debuff('x.one'))
    expect(t.own('trickStacks')).toBe(1)
    t.turn('w', () => expect(t.own('trickStacks')).toBe(1))
    expect(t.own('trickStacks')).toBe(0)
    t.debuff('x.two')
    expect(t.own('trickStacks')).toBe(1)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(ItsShowtime, 'Hunt').instance()).toEqual({})
  })
})

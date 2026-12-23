import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { Reminiscence } from './reminiscence'

const make = () => coneSetup(Reminiscence, 'Remembrance')

describe('Reminiscence (20022)', () => {
  it('a stack at each turn start of the memosprite, up to 4', () => {
    const t = make()
    const id = t.memo('w')
    expect(t.own('dmgStacks')).toBe(0)
    t.turn(id, () => expect(t.own('dmgStacks')).toBe(1))
    for (let i = 0; i < 5; i++) t.turn(id)
    expect(t.own('dmgStacks')).toBe(4)
  })

  it('the wearer\'s own turns and a teammate\'s memosprite give none', () => {
    const t = make()
    const other = t.memo('a')
    t.turn('w')
    t.turn(other)
    expect(t.own('dmgStacks')).toBe(0)
  })

  it('the stacks go when the memosprite leaves', () => {
    const t = make()
    const id = t.memo('w')
    t.turn(id)
    t.battle.removeMemosprite(id)
    expect(t.own('dmgStacks')).toBe(0)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(Reminiscence, 'Hunt').instance()).toEqual({})
  })
})

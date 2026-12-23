import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { Void } from './void'

describe('Void (20004)', () => {
  it('is up from the start through the wearer\'s third turn, counted at its end', () => {
    const t = coneSetup(Void, 'Nihility')
    expect(t.own('initialEhrBuff')).toBe(true)
    t.turn('w')
    t.turn('w')
    t.turn('w', () => expect(t.own('initialEhrBuff')).toBe(true))
    expect(t.own('initialEhrBuff')).toBe(false)
  })

  it('counts the wearer\'s turns, not a teammate\'s', () => {
    const t = coneSetup(Void, 'Nihility')
    for (let i = 0; i < 4; i++) t.battle.timeline.bus.emit('turnEnd', { unit: 'a', serial: i + 1, index: i + 1, at: 0, cycle: 1 })
    expect(t.own('initialEhrBuff')).toBe(true)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(Void, 'Hunt').instance()).toEqual({})
  })
})

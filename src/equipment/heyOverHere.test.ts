import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { HeyOverHere } from './heyOverHere'

describe('Hey, Over Here', () => {
  const make = () => setup([{ key: 'w', cone: HeyOverHere }])
  const on = { postSkillHealBuff: true }
  const off = { postSkillHealBuff: false }
  it('is off until a Skill, and already on while it resolves', () => {
    const t = make()
    t.act('w', 'basic')
    expect(t.own('w')).toEqual(off)
    let during: unknown
    t.battle.timeline.bus.on('damageDealt', () => { during = t.own('w') })
    t.act('w', 'skill')
    expect(during).toEqual(on)
  })
  it('lasts the two turns after the one it was used in, dropping at the end of the second', () => {
    const t = make()
    t.inTurn('w', () => t.act('w', 'skill'))
    t.turn('w')
    expect(t.own('w')).toEqual(on)
    t.inTurn('w', () => expect(t.own('w')).toEqual(on))
    expect(t.own('w')).toEqual(off)
  })
})

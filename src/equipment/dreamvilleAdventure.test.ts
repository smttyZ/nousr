import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { DreamvilleAdventure } from './dreamvilleAdventure'

const off = { basicDmgBuff: false, skillDmgBuff: false, ultDmgBuff: false }

describe('Dreamville Adventure', () => {
  const make = () => setup([{ key: 'w', cone: DreamvilleAdventure }, { key: 'a' }])
  it('is off until the wearer acts, then holds the last type, for everyone', () => {
    const t = make()
    expect(t.own('w')).toEqual(off)
    expect(t.told('w', 'a')).toEqual(off)
    t.act('w', 'skill')
    expect(t.told('w', 'a')).toEqual({ ...off, skillDmgBuff: true })
    expect(t.own('w')).toEqual({ ...off, skillDmgBuff: true })
    t.act('w', 'ultimate')
    expect(t.told('w', 'a')).toEqual({ ...off, ultDmgBuff: true })
    t.act('w', 'basic')
    expect(t.told('w', 'a')).toEqual({ ...off, basicDmgBuff: true })
    t.act('w', 'followUp')
    t.act('a', 'skill')
    expect(t.told('w', 'a')).toEqual({ ...off, basicDmgBuff: true })
  })
  it('does not expire with turns', () => {
    const t = make()
    t.act('w', 'skill')
    t.turn('w')
    t.turn('w')
    expect(t.told('w', 'a')).toEqual({ ...off, skillDmgBuff: true })
  })
  it('two wearers share one state: the latest action wins', () => {
    const t = setup([{ key: 'w', cone: DreamvilleAdventure }, { key: 'v', cone: DreamvilleAdventure }])
    t.act('w', 'skill')
    t.act('v', 'ultimate')
    expect(t.told('w', 'v')).toEqual(off)
    expect(t.told('v', 'w')).toEqual({ ...off, ultDmgBuff: true })
  })
  it('goes with a downed wearer', () => {
    const t = make()
    t.act('w', 'skill')
    t.kill('w')
    expect(t.told('w', 'a')).toEqual(off)
  })
})

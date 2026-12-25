import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { AfterTheCharmonyFall } from './afterTheCharmonyFall'

function setup(superimposition = 1) {
  const t = wearing(AfterTheCharmonyFall, { path: 'Erudition', superimposition, mates: ['a'] })
  return { ...t, spd: () => t.battle.timeline.modifiers.spdPct('w'), on: () => t.switches().spdBuff }
}

describe('After the Charmony Fall (21045)', () => {
  it('SPD after the wearer\'s Ultimate, 8% at S1 and 16% at S5', () => {
    for (const [level, spd] of [[1, 0.08], [5, 0.16]] as const) {
      const t = setup(level)
      t.act('skill')
      t.act('ultimate', 'a')
      expect([t.on(), t.spd()]).toEqual([false, 0])
      t.act('ultimate')
      expect(t.on()).toBe(true)
      expect(t.spd()).toBeCloseTo(spd)
    }
  })

  it('not on the Ultimate\'s own hits; 2 turns counted at turn end', () => {
    const t = setup()
    let during: unknown
    t.battle.timeline.bus.on('damageDealt', () => (during = t.on()))
    t.act('ultimate')
    expect(during).toBe(false)
    t.endTurn()
    t.startTurn()
    expect(t.on()).toBe(true)
    t.endTurn()
    expect([t.on(), t.spd()]).toEqual([false, 0])
  })
})

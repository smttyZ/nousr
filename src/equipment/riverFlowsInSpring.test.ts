import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { RiverFlowsInSpring } from './riverFlowsInSpring'

function setup(superimposition = 1) {
  const t = wearing(RiverFlowsInSpring, { path: 'Hunt', superimposition, mates: ['a'] })
  const buffs = () => Object.fromEntries((t.state().injectedBuffs ?? []).map((b) => [b.stat, b.value]))
  const spd = () => t.battle.timeline.modifiers.spdPct('w')
  /** One enemy attack on `unit`, `hits` expected hits; `lost` is whether HP was taken. */
  const hit = (unit: string, hits: number, lost = true) => {
    if (lost) t.battle.timeline.bus.emit('hpLost', { unit, amount: 10, cause: 'damage', source: 'enemy1' })
    t.battle.timeline.bus.emit('allyHit', { unit, enemy: 'enemy1', attack: 'strike', hits, damage: 10 })
  }
  return { ...t, buffs, spd, hit }
}

describe('River Flows in Spring (21024)', () => {
  it('SPD and DMG from the start, with Fribbels\' switch off', () => {
    const t = setup()
    expect(t.switches()).toEqual({ spdDmgBuff: false })
    expect(t.buffs()).toEqual({ SPD_PERCENT: 0.08, DMG_PERCENT: 0.12 })
    expect(t.spd()).toBeCloseTo(0.08)
  })

  it('S5: 12% and 24%', () => {
    const t = setup(5)
    expect(t.buffs()).toEqual({ SPD_PERCENT: 0.12, DMG_PERCENT: 0.24 })
    expect(t.spd()).toBeCloseTo(0.12)
  })

  it('is lost with the chance of losing HP, and comes back at the end of the wearer\'s turn', () => {
    const t = setup()
    t.hit('w', 0.25)
    expect(t.buffs().DMG_PERCENT).toBeCloseTo(0.09)
    expect(t.spd()).toBeCloseTo(0.06)
    t.hit('w', 1)
    expect(t.buffs()).toEqual({})
    expect(t.spd()).toBe(0)
    t.endTurn('a')
    t.startTurn()
    expect(t.buffs()).toEqual({})
    t.endTurn()
    expect(t.buffs().DMG_PERCENT).toBeCloseTo(0.12)
    expect(t.spd()).toBeCloseTo(0.08)
  })

  it('a hit that takes no HP, spent HP, or a hit on a teammate keeps it', () => {
    const t = setup()
    t.hit('w', 1, false)
    t.battle.timeline.bus.emit('hpLost', { unit: 'w', amount: 10, cause: 'consume', source: 'w' })
    t.battle.timeline.bus.emit('allyHit', { unit: 'w', enemy: 'enemy1', attack: 'strike', hits: 1, damage: 0 })
    t.hit('a', 1)
    expect(t.buffs().DMG_PERCENT).toBeCloseTo(0.12)
    // HP moved to the wearer by a redirect during a teammate's hit does not count for a later shielded hit.
    t.battle.timeline.bus.emit('hpLost', { unit: 'w', amount: 10, cause: 'damage', source: 'enemy1' })
    t.battle.timeline.bus.emit('allyHit', { unit: 'a', enemy: 'enemy1', attack: 'strike', hits: 1, damage: 10 })
    t.hit('w', 1, false)
    expect(t.buffs().DMG_PERCENT).toBeCloseTo(0.12)
  })
})

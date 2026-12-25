import { describe, expect, it } from 'vitest'
import { SprightlyVonwacq } from './sprightlyVonwacq'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const gauge = (baseSpd: number, start = true) => {
  const wearer = memberOf('w', scriptedKit('w'), { module: SprightlyVonwacq, pieces: 2 }, { baseSpd })
  const battle = battleOf([wearer], [idle('w')], recordingKernel().kernel)
  if (start) battle.timeline.bus.emit('battleStart', { at: 0 })
  return battle.timeline.gauge('w')
}

describe('Sprightly Vonwacq (308)', () => {
  it('advances 40% at battle start at 120 SPD or more', () => {
    expect(gauge(120)).toBeCloseTo(6000, 6)
    expect(gauge(140)).toBeCloseTo(6000, 6)
  })

  it('does nothing below 120 SPD, or before the battle starts', () => {
    expect(gauge(119.9)).toBeCloseTo(10_000, 6)
    expect(gauge(120, false)).toBeCloseTo(10_000, 6)
  })

  it('a run emits the start', () => {
    const wearer = memberOf('w', scriptedKit('w'), { module: SprightlyVonwacq, pieces: 2 }, { baseSpd: 125 })
    const battle = battleOf([wearer], [idle('w')], recordingKernel().kernel)
    const at: number[] = []
    battle.timeline.bus.on('turnStart', (t) => void (t.unit === 'w' && at.push(t.at)))
    battle.run()
    expect(at[0]).toBeCloseTo(6000 / 125, 6)
  })
})

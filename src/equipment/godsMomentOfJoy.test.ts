import { describe, expect, it } from 'vitest'
import { ZERO_STATS } from '../kernel/testing'
import { GodsMomentOfJoy } from './godsMomentOfJoy'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const pieces = 2 as const

function setup(elation: number) {
  const { kernel } = recordingKernel(() => ({ ...ZERO_STATS, ELATION: elation }))
  return battleOf(
    [memberOf('me', scriptedKit('me'), { module: GodsMomentOfJoy, pieces }), memberOf('a', scriptedKit('a'))],
    [idle('me'), idle('a')],
    kernel,
  )
}

/** How far the wearer`s action was advanced by the start of battle, in gauge. */
function advance(elation: number, starts = 1): number[] {
  const battle = setup(elation)
  const before = [battle.timeline.gauge('me'), battle.timeline.gauge('a')]
  for (let i = 0; i < starts; i++) battle.timeline.bus.emit('battleStart', {} as never)
  return [before[0]! - battle.timeline.gauge('me'), before[1]! - battle.timeline.gauge('a')]
}

describe('God`s Moment of Joy', () => {
  it('advances the wearer by 40% when their Elation is 40% or higher at the start of battle', () => {
    expect(advance(0.4)[0]).toBeCloseTo(4000, 6)
    expect(advance(0.4)[1]).toBe(0)
    expect(advance(0.9)[0]).toBeCloseTo(4000, 6)
    expect(advance(Math.fround(0.4) - 1e-7)[0]).toBeCloseTo(4000, 6)
  })

  it('does nothing below 40%', () => {
    expect(advance(0.399)).toEqual([0, 0])
  })

  it('fires once', () => {
    expect(advance(0.4, 2)[0]).toBeCloseTo(4000, 6)
  })
})

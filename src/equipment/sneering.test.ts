import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { Sneering } from './sneering'

function setup(superimposition = 1) {
  const t = wearing(Sneering, { path: 'Elation', superimposition })
  const start = () => t.battle.timeline.bus.emit('ahaInstantStart', { punchline: 5, extra: false })
  const end = () => t.battle.timeline.bus.emit('ahaInstantEnd', { punchline: 5, extra: false, participants: ['w'], dealt: 0 })
  const elation = () => t.state().injectedBuffs?.map((b) => [b.stat, b.value])
  return { ...t, start, end, elation }
}

describe('Sneering (20023)', () => {
  it('Elation from the start of an Aha Instant to its end, 16% at S1 and 32% at S5; Fribbels\' switch off', () => {
    for (const [level, value] of [[1, 0.16], [5, 0.32]] as const) {
      const t = setup(level)
      expect(t.switches()).toEqual({ elationBuff: false })
      expect(t.elation()).toBeUndefined()
      t.start()
      expect(t.elation()).toEqual([['ELATION', value]])
      t.end()
      expect(t.elation()).toBeUndefined()
      expect(t.switches()).toEqual({ elationBuff: false })
    }
  })
})

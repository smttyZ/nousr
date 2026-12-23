import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { PerfectTiming } from './perfectTiming'

describe('Perfect Timing', () => {
  it('has no behaviour of its own (Fribbels derives the healing)', () => {
    const t = setup([{ key: 'w', cone: PerfectTiming }])
    expect(t.own('w')).toBeUndefined()
  })
})

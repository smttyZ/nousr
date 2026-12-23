import { describe, expect, it } from 'vitest'
import { setup } from './coneHarness'
import { DestinysThreadsForewoven } from './destinysThreadsForewoven'

describe("Destiny's Threads Forewoven", () => {
  it('has no behaviour of its own (Fribbels computes the boost from DEF)', () => {
    const t = setup([{ key: 'w', cone: DestinysThreadsForewoven }])
    expect(t.own('w')).toBeUndefined()
  })
})

import { describe, expect, it } from 'vitest'
import { TaliaKingdomOfBanditry } from './taliaKingdomOfBanditry'

/** The threshold itself is Fribbels' and is checked against the kernel in src/kernel/fribbels/rappa.integration.test.ts. */
describe('Talia: Kingdom of Banditry', () => {
  it('is set 307, an ornament with nothing to supply', () => {
    expect(TaliaKingdomOfBanditry).toMatchObject({ type: 'ornament', name: 'Talia: Kingdom of Banditry', setId: '307' })
    expect(TaliaKingdomOfBanditry.create).toBeTypeOf('function')
  })
})

import { describe, expect, it } from 'vitest'
import { EyesOfThePrey } from './eyesOfThePrey'

describe('Eyes of the Prey (21008)', () => {
  it('has no behaviour of its own: both bonuses are always on and Fribbels applies them', () => {
    expect(EyesOfThePrey.id).toBe('21008')
    expect(EyesOfThePrey.create(undefined as never, undefined as never)).toEqual({})
  })
})

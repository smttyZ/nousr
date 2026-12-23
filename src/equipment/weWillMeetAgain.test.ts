import { describe, expect, it } from 'vitest'
import { coneSetup } from './coneTestKit'
import { WeWillMeetAgain } from './weWillMeetAgain'

describe('We Will Meet Again (21029)', () => {
  it('refuses a Nihility wearer', () => {
    expect(() => coneSetup(WeWillMeetAgain, 'Nihility')).toThrow(/We Will Meet Again \(21029\) is not modelled/)
  })

  it('does nothing on another Path', () => {
    expect(coneSetup(WeWillMeetAgain, 'Hunt').instance()).toEqual({})
  })
})

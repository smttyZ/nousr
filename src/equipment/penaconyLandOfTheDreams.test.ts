import { describe, expect, it } from 'vitest'
import { PenaconyLandOfTheDreams } from './penaconyLandOfTheDreams'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const NAME = 'Penacony, Land of the Dreams'

describe('Penacony, Land of the Dreams', () => {
  const setup = () => {
    const w = memberOf('w', scriptedKit('w'), { module: PenaconyLandOfTheDreams, pieces: 2 })
    const a = memberOf('a', scriptedKit('a'))
    const { kernel } = recordingKernel()
    const battle = battleOf([w, a], [idle('w'), idle('a')], kernel)
    return { battle, gear: instanceOf(battle, 'w') }
  }

  it('gives the team flag to teammates and the memosprite switch to the wearer', () => {
    const t = setup()
    expect(t.gear.teammateState!(t.battle.member('a'), 'enemy1')).toEqual({ teamOrnamentSet: NAME })
    expect(t.gear.attackerState!('enemy1')).toEqual({ setConditionals: { [NAME]: true } })
  })

  it('stops giving it once the wearer is downed', () => {
    const t = setup()
    t.battle.party.takeDamage('w', 1e12, 'enemy1')
    expect(t.gear.teammateState!(t.battle.member('a'), 'enemy1')).toEqual({})
  })
})

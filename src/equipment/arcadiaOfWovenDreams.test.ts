import { describe, expect, it } from 'vitest'
import { ArcadiaOfWovenDreams } from './arcadiaOfWovenDreams'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

function setup(members: number) {
  const keys = ['me', 'b', 'c', 'd'].slice(0, members)
  const battle = battleOf(
    keys.map((k) => memberOf(k, scriptedKit(k), k === 'me' ? { module: ArcadiaOfWovenDreams, pieces: 2 } : undefined)),
    keys.map(idle),
    recordingKernel().kernel,
  )
  const count = () => battle.member('me').equipmentInstances[1]!.attackerState!(battle.primary).setConditionals!['Arcadia of Woven Dreams']
  const summon = (owner: string, name: string) =>
    battle.addMemosprite({ id: `${owner}.${name}`, owner, name, maxHp: 100, baseAggro: 1, takeTurn: () => {} })
  return { battle, count, summon }
}

describe('Arcadia of Woven Dreams', () => {
  it('gives the live number of ally targets: characters and memosprites', () => {
    const t = setup(3)
    expect(t.count()).toBe(3)
    t.summon('me', 'evey')
    t.summon('b', 'netherwing')
    expect(t.count()).toBe(5)
    t.battle.removeMemosprite('me.evey', 'removed')
    expect(t.count()).toBe(4)
  })

  it('leaves out a downed character and Demiurge, which is Out-of-Bounds', () => {
    const t = setup(4)
    t.summon('me', 'demiurge')
    expect(t.count()).toBe(4)
    t.battle.party.takeDamage('d', 1e12, t.battle.primary)
    expect(t.count()).toBe(3)
  })

  it('stops at 8', () => {
    const t = setup(4)
    for (const i of [1, 2, 3, 4, 5]) t.summon('me', `pet${i}`)
    expect(t.count()).toBe(8)
  })
})

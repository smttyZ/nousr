import { describe, expect, it } from 'vitest'
import type { TurnInfo } from '../engine'
import { COMBURENT, DivineQueryingMasterSmith } from './divineQueryingMasterSmith'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import type { SetPieces } from './equipment'

const NAME = 'Divine-Querying Master Smith'
const ID = `${COMBURENT}:a`

function setup(pieces: SetPieces = 4) {
  const battle = battleOf(
    [memberOf('a', scriptedKit('a'), { module: DivineQueryingMasterSmith, pieces }), memberOf('b', scriptedKit('b'))],
    [idle('a'), idle('b')],
    recordingKernel().kernel,
    { enemyCount: 2 },
  )
  const instance = battle.member('a').equipmentInstances[1]!
  const down = (source = 'a', enemy = 'enemy1', id = 'mortenax_blade.balefire_bind') =>
    battle.applyDebuff({ id: `${id}:${source}`, target: enemy, source })
  const has = (who: string) => battle.timeline.modifiers.has(who, ID)
  const attack = () =>
    battle.performAction('a', 'basic', 'basic', () => battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }))
  let serial = 0
  const tick = (unit: string, phase: 'turnStart' | 'turnEnd', turnSerial = ++serial) => {
    const info: TurnInfo = { unit, serial: turnSerial, index: turnSerial, at: 0, cycle: 1 }
    battle.timeline.modifiers.tick(info, phase)
  }
  const mine = (enemy: string) => instance.attackerState!(enemy).setConditionals![NAME]
  return { battle, instance, down, has, attack, tick, mine }
}

describe('Divine-Querying Master Smith', () => {
  it('2 pieces supply nothing', () => {
    const t = setup(2)
    t.down()
    expect(t.has('b')).toBe(false)
    expect(t.instance).toEqual({})
  })

  it('a DEF reduction by the wearer gives every ally Comburent; one by someone else does not', () => {
    const t = setup()
    t.down('b')
    expect([t.has('a'), t.has('b')]).toEqual([false, false])
    t.down('a')
    expect([t.has('a'), t.has('b')]).toEqual([true, true])
  })

  it('a debuff that does not reduce DEF does nothing', () => {
    const t = setup()
    t.down('a', 'enemy1', 'mortenax_blade.taunt')
    expect(t.has('a')).toBe(false)
  })

  it('cannot trigger again until the wearer has attacked', () => {
    const t = setup()
    t.down()
    t.tick('b', 'turnEnd')
    t.tick('b', 'turnEnd')
    expect(t.has('b')).toBe(false)
    t.down()
    expect(t.has('b')).toBe(false)
    t.attack()
    t.down()
    expect(t.has('b')).toBe(true)
  })

  it('Comburent lasts two of the holder\'s turns, counted at their end', () => {
    const t = setup()
    t.down()
    t.tick('b', 'turnStart')
    t.tick('b', 'turnEnd')
    t.tick('b', 'turnStart')
    expect(t.has('b')).toBe(true)
    t.tick('b', 'turnEnd')
    expect(t.has('b')).toBe(false)
  })

  it('the wearer\'s menu: 0 with no DEF reduction, 1 against one without Comburent, 2 with both; teammates get the flag', () => {
    const t = setup()
    const b = t.battle.member('b')
    expect(t.mine('enemy1')).toBe(0)
    expect(t.instance.teammateState!(b, 'enemy1')).toEqual({})
    t.down()
    expect([t.mine('enemy1'), t.mine('enemy2')]).toEqual([2, 0])
    expect(t.instance.teammateState!(b, 'enemy2')).toEqual({ teamRelicSet: NAME })
    t.tick('a', 'turnEnd')
    t.tick('a', 'turnEnd')
    expect(t.mine('enemy1')).toBe(1)
  })
})

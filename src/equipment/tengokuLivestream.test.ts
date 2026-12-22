import { describe, expect, it } from 'vitest'
import { battleOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { TengokuLivestream } from './tengokuLivestream'

const turn = (serial: number) => ({ unit: 'a', serial, index: serial, at: 0, cycle: 1 })

function setup() {
  const battle = battleOf(
    [memberOf('a', scriptedKit('a'), { module: TengokuLivestream, pieces: 2 }), memberOf('b', scriptedKit('b'))],
    [],
    recordingKernel().kernel,
  )
  const on = () => battle.member('a').equipmentInstances[1]!.attackerState!('enemy1').setConditionals!['Tengoku@Livestream']
  const spend = (n: number, by = 'a') => {
    battle.gainSkillPoints(5)
    battle.spendSkillPoints(n, by)
  }
  const nextTurn = (serial: number) => battle.timeline.bus.emit('turnStart', turn(serial))
  return { battle, on, spend, nextTurn }
}

describe('Tengoku@Livestream', () => {
  it('needs 3 points consumed by the wearer in one turn', () => {
    const t = setup()
    t.spend(2)
    t.spend(3, 'b')
    expect(t.on()).toBe(false)
    t.nextTurn(1)
    t.spend(2)
    expect(t.on()).toBe(false)
    t.spend(1)
    expect(t.on()).toBe(true)
  })

  it('gaining points is not consuming', () => {
    const t = setup()
    t.battle.spendSkillPoints(3, 'b')
    t.battle.gainSkillPoints(3, 'a')
    expect(t.on()).toBe(false)
  })

  it('lasts 3 of the wearer\'s turns, counted at their end', () => {
    const t = setup()
    t.spend(3)
    for (let i = 2; i <= 4; i++) {
      t.battle.timeline.modifiers.tick(turn(i), 'turnStart')
      expect(t.on()).toBe(true)
      t.battle.timeline.modifiers.tick(turn(i), 'turnEnd')
    }
    expect(t.on()).toBe(false)
  })

  it('triggers once per turn, and again the next', () => {
    const t = setup()
    t.nextTurn(1)
    t.spend(3)
    t.battle.timeline.modifiers.tick(turn(2), 'turnEnd')
    t.spend(3)
    expect(t.battle.timeline.modifiers.get('a', 'set.324:a')!.turnsLeft).toBe(2)
    t.nextTurn(2)
    t.spend(3)
    expect(t.battle.timeline.modifiers.get('a', 'set.324:a')!.turnsLeft).toBe(3)
  })
})

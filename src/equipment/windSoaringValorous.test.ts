import { describe, expect, it } from 'vitest'
import { TheWindSoaringValorous } from './windSoaringValorous'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const NAME = 'The Wind-Soaring Valorous'

function setup(pieces: 2 | 4) {
  const w = memberOf('w', scriptedKit('w'), { module: TheWindSoaringValorous, pieces })
  const a = memberOf('a', scriptedKit('a'))
  const { kernel } = recordingKernel()
  const battle = battleOf([w, a], [idle('w'), idle('a')], kernel)
  const gear = instanceOf(battle, 'w')
  const on = () => gear.attackerState?.('enemy1').setConditionals?.[NAME]
  const followUp = (who: string) => battle.performAction(who, 'fua', 'followUp', () => {})
  return { battle, gear, on, followUp }
}

describe('The Wind-Soaring Valorous', () => {
  it('4 pieces: Ultimate DMG on after the wearer\'s Follow-Up, not another\'s or another kind of action', () => {
    const t = setup(4)
    expect(t.on()).toBe(false)
    t.followUp('a')
    t.battle.performAction('w', 'basic', 'basic', () => {})
    expect(t.on()).toBe(false)
    t.followUp('w')
    expect(t.on()).toBe(true)
  })

  it('has it from the start of the Follow-Up itself', () => {
    const t = setup(4)
    let seen: unknown
    t.battle.performAction('w', 'fua', 'followUp', () => {
      seen = t.on()
    })
    expect(seen).toBe(true)
  })

  it('ends at the end of the wearer\'s next turn', () => {
    const t = setup(4)
    t.followUp('w')
    const seen: unknown[] = []
    t.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === 'w') seen.push(t.on())
    })
    t.battle.run()
    expect(seen.slice(0, 2)).toEqual([true, false])
  })

  it('still up while the wearer acts on that turn, so the countdown is at the turn\'s end', () => {
    const t = setup(4)
    t.followUp('w')
    const seen: unknown[] = []
    t.battle.timeline.bus.on('actionStarted', (action) => {
      if (action.actor === 'w') seen.push(t.on())
    })
    t.battle.run()
    expect(seen.slice(0, 2)).toEqual([true, false])
  })

  it('2 pieces: nothing', () => {
    const t = setup(2)
    t.followUp('w')
    expect(t.on()).toBeUndefined()
  })
})

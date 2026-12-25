import { describe, expect, it } from 'vitest'
import { edaciousHereticId, TheEdaciousHeretic } from './theEdaciousHeretic'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import type { TurnInfo } from '../engine'

function setup(pieces: 2 | 4 = 4) {
  const { kernel, requests } = recordingKernel()
  const battle = battleOf([memberOf('w', scriptedKit('w'), { module: TheEdaciousHeretic, pieces })], [idle('w')], kernel)
  const use = (name: string) => battle.member('w').instance.actions[name]!.use()
  const on = () => instanceOf(battle, 'w').attackerState?.('enemy1' as never)?.setConditionals?.['The Edacious Heretic']
  const held = () => battle.timeline.modifiers.get('w', edaciousHereticId('w'))
  let serial = 100
  const turn = () => {
    const info: TurnInfo = { unit: 'w', serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  return { battle, requests, use, on, held, turn }
}

describe('The Edacious Heretic (134)', () => {
  it('4 pieces: the Basic ATK turns the ATK buff on and is priced with it; other actions do not', () => {
    const t = setup()
    t.use('skill')
    expect(t.on()).toBe(false)
    t.use('basic')
    expect(t.on()).toBe(true)
    expect(t.requests.at(-1)!.setConditionals).toMatchObject({ 'The Edacious Heretic': true })
  })

  it('lasts 2 turns, counted at turn end', () => {
    const t = setup()
    t.use('basic')
    expect(t.held()!.duration!.tick).toBe('turnEnd')
    expect(t.held()!.turnsLeft).toBe(2)
    t.turn()
    expect(t.on()).toBe(true)
    t.turn()
    expect(t.on()).toBe(false)
  })

  it('2 pieces: nothing of its own', () => {
    const t = setup(2)
    t.use('basic')
    expect(t.held()).toBeUndefined()
  })
})

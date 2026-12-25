import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { TheFinaleOfALie } from './theFinaleOfALie'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import type { MemberEquipment } from './equipment'

const UMBRA = 'lightcone.23056.umbra_devourer'

function setup(keys: string[] = ['a', 'b'], wearers: string[] = ['a']) {
  const members = keys.map((key) => {
    const member = memberOf(key, scriptedKit(key))
    if (wearers.includes(key)) member.equipment = { lightCone: TheFinaleOfALie, sets: [] } satisfies MemberEquipment
    return member
  })
  const battle = battleOf(members, keys.map(idle), recordingKernel().kernel)
  return battle
}

const follow = (battle: Battle, key: string, kind: 'followUp' | 'basic' = 'followUp') => battle.performAction(key, 'f', kind, () => {})
const has = (battle: Battle, key: string) => battle.timeline.modifiers.has(key, UMBRA)
const end = (battle: Battle, key: string, serial: number) => battle.timeline.modifiers.tick({ unit: key, serial, index: serial, at: 0, cycle: 1 }, 'turnEnd')
const own = (battle: Battle, key: string) => battle.member(key).equipmentInstances[0]!.attackerState!('enemy1').lightConeConditionals
const given = (battle: Battle, wearer: string, attacker: string) =>
  battle.member(wearer).equipmentInstances[0]!.teammateState!(battle.member(attacker), 'enemy1').lightConeConditionals

describe('The Finale of a Lie', () => {
  it('has the buff from the start, for 3 of the wearer\'s turns, counted at turn end', () => {
    const battle = setup()
    expect(own(battle, 'a')).toEqual({ umbraDevourerBuff: true })
    battle.timeline.modifiers.tick({ unit: 'a', serial: 1, index: 1, at: 0, cycle: 1 }, 'turnStart')
    end(battle, 'a', 1)
    end(battle, 'b', 2)
    end(battle, 'a', 3)
    expect(has(battle, 'a')).toBe(true)
    end(battle, 'a', 4)
    expect(own(battle, 'a')).toEqual({ umbraDevourerBuff: false })
  })

  it('comes back after every 4th Follow-Up of the wearer, not after other actions or other members\'', () => {
    const battle = setup()
    for (let i = 1; i <= 3; i++) end(battle, 'a', i)
    for (let i = 0; i < 3; i++) follow(battle, 'a')
    follow(battle, 'a', 'basic')
    for (let i = 0; i < 4; i++) follow(battle, 'b')
    expect(has(battle, 'a')).toBe(false)
    // The 4th already has it.
    let during: unknown
    battle.performAction('a', 'f', 'followUp', () => (during = has(battle, 'a')))
    expect(during).toBe(true)
    expect(has(battle, 'a')).toBe(true)
    // ... and again only after 4 more.
    for (let i = 4; i <= 6; i++) end(battle, 'a', i)
    for (let i = 0; i < 3; i++) follow(battle, 'a')
    expect(has(battle, 'a')).toBe(false)
    follow(battle, 'a')
    expect(has(battle, 'a')).toBe(true)
  })

  it('gives teammates the switch only while it is up', () => {
    const battle = setup()
    expect(given(battle, 'a', 'b')).toEqual({ umbraDevourerBuff: true })
    for (let i = 1; i <= 3; i++) end(battle, 'a', i)
    expect(given(battle, 'a', 'b')).toEqual({ umbraDevourerBuff: false })
  })

  it('does not stack with a second wearer: the DMG taken increase counts once', () => {
    const battle = setup(['a', 'b', 'c'], ['a', 'b'])
    // Someone without it: only the first wearer gives it.
    expect(given(battle, 'a', 'c')).toEqual({ umbraDevourerBuff: true })
    expect(given(battle, 'b', 'c')).toEqual({ umbraDevourerBuff: false })
    // A wearer attacking holds its own, so the other gives none.
    expect(given(battle, 'a', 'b')).toEqual({ umbraDevourerBuff: false })
    expect(given(battle, 'b', 'a')).toEqual({ umbraDevourerBuff: false })
    // The first one lapses: the second gives it.
    for (let i = 1; i <= 3; i++) end(battle, 'a', i)
    expect(given(battle, 'b', 'c')).toEqual({ umbraDevourerBuff: true })
    expect(given(battle, 'b', 'a')).toEqual({ umbraDevourerBuff: true })
  })
})

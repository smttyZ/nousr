import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import type { CombatStats } from '../kernel/types'
import { ZERO_STATS } from '../kernel/testing'
import { battleOf, byAttacker, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { SubspaceAscCenter } from './subspaceAscCenter'

const NAME = 'Subspace ASC Center'
const set = { module: SubspaceAscCenter, pieces: 2 as const }

/** 'w' (and 'v' when `second` is given) wear the set; 'f' does not. The kernel's SPD follows the timeline unless `kernelSpd` is set. */
function team(spd: number, options: { second?: number, kernelSpd?: number } = {}) {
  let battle: Battle
  const { kernel, requests } = recordingKernel((request): CombatStats => {
    const key = request.attacker.characterId
    const own = key === 'w' && options.kernelSpd !== undefined ? options.kernelSpd : battle.timeline.has(key) ? battle.timeline.spd(key) : 0
    return { ...ZERO_STATS, SPD: own }
  })
  const members = [memberOf('w', scriptedKit('w'), set, { baseSpd: spd }), memberOf('f', scriptedKit('f'), undefined, { baseSpd: 100 })]
  if (options.second !== undefined) members.push(memberOf('v', scriptedKit('v'), set, { baseSpd: options.second }))
  battle = battleOf(members, members.map((m) => idle(m.key)), kernel)
  return { battle, requests }
}

/** [value, target] of every buff the wearer injects into its own request. */
const own = (battle: Battle, key = 'w') =>
  (instanceOf(battle, key).attackerState!(battle.primary).injectedBuffs ?? []).map((b) => [b.value, b.target])
/** The same for what it gives the friend 'f'. */
const given = (battle: Battle, key = 'w') =>
  (instanceOf(battle, key).teammateState!(battle.member('f'), battle.primary).injectedBuffs ?? []).map((b) => [b.value, b.target])

describe('Subspace ASC Center', () => {
  it('is the ornament set Fribbels calls by name, with its set id', () => {
    expect(SubspaceAscCenter).toMatchObject({ kind: 'set', type: 'ornament', name: NAME, setId: '330' })
  })

  it('at SPD 145: 18% to the wearer and the team, and Fribbels\' 15% on the wearer cancelled', () => {
    const { battle } = team(145)
    expect(own(battle)).toEqual([[0.18, 'team'], [-0.15, 'team']])
    expect(given(battle)).toEqual([[0.18, 'team']])
    expect(instanceOf(battle, 'w').teammateState!(battle.member('f'), battle.primary).teamOrnamentSet).toBeUndefined()
    expect(instanceOf(battle, 'w').attackerState!(battle.primary).injectedBuffs!.every((b) => b.stat === 'BREAK_EFFECT')).toBe(true)
  })

  it('under 145: nothing', () => {
    const { battle } = team(144.9)
    expect(own(battle)).toEqual([])
    expect(given(battle)).toEqual([])
  })

  it('judged on entering combat: a later SPD buff gives no team buff, and Fribbels\' own 15% is still cancelled', () => {
    const { battle } = team(140)
    battle.timeline.bus.emit('battleStart', { at: 0 })
    battle.timeline.modifiers.apply({ id: 'haste', target: 'w', source: 'f', spdFlat: 10 })
    expect(own(battle)).toEqual([[-0.15, 'team']])
    expect(given(battle)).toEqual([])
  })

  it('judged on entering combat: losing SPD later keeps the team buff', () => {
    const { battle } = team(150)
    battle.timeline.bus.emit('battleStart', { at: 0 })
    battle.timeline.modifiers.apply({ id: 'slow', target: 'w', source: 'x', spdFlat: -20 })
    expect(own(battle)).toEqual([[0.18, 'team']])
    expect(given(battle)).toEqual([[0.18, 'team']])
  })

  it('does not stack: of two wearers one gives it, each still cancels its own 15%', () => {
    const { battle } = team(150, { second: 160 })
    battle.timeline.bus.emit('battleStart', { at: 0 })
    expect(given(battle, 'w')).toEqual([[0.18, 'team']])
    expect(given(battle, 'v')).toEqual([])
    expect(own(battle, 'v')).toEqual([[-0.15, 'team']])
  })

  it('a slow first wearer leaves the buff to the second', () => {
    const { battle } = team(100, { second: 160 })
    battle.timeline.bus.emit('battleStart', { at: 0 })
    expect(given(battle, 'w')).toEqual([])
    expect(given(battle, 'v')).toEqual([[0.18, 'team']])
  })

  it('reaches the friend\'s kernel request in a real run', () => {
    const { battle, requests } = team(150)
    battle.run()
    const mine = byAttacker(requests, 'f')
    expect(mine.length).toBeGreaterThan(0)
    expect(mine.every((r) => r.injectedBuffs?.some((b) => b.value === 0.18 && b.stat === 'BREAK_EFFECT'))).toBe(true)
    expect(mine.every((r) => !r.injectedBuffs?.some((b) => b.value < 0))).toBe(true)
  })

  it.each([[150, 130], [130, 150]])('stops the run when the timeline has %s SPD and the kernel %s', (spd, kernelSpd) => {
    const { battle } = team(spd, { kernelSpd })
    expect(() => battle.run()).toThrow(/different sides of the 145 SPD threshold/)
  })
})

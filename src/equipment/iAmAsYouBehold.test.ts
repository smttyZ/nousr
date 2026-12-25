import { describe, expect, it } from 'vitest'
import type { TurnInfo } from '../engine'
import type { Battle, MemberSetup } from '../battle/battle'
import { IAmAsYouBehold } from './iAmAsYouBehold'
import { battleOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const MOD = (key: string) => `lightcone.23062.kings_entertainment:${key}`

function wearer(key: string, options: { level?: number, path?: 'Destruction' | 'Harmony', maxEnergy?: number, energyRegen?: number } = {}): MemberSetup {
  const { level = 1, path = 'Destruction', maxEnergy = 360, energyRegen = 0 } = options
  const kit = { ...scriptedKit(key, [], maxEnergy), path }
  const m = memberOf(key, kit, undefined, { energyRegen })
  m.kernel = { ...m.kernel, unit: { ...m.kernel.unit, superimposition: level, lightConeId: '23062' } }
  m.equipment = { lightCone: IAmAsYouBehold, sets: [] }
  return m
}

function setup(members: MemberSetup[]) {
  const battle = battleOf(members, [], recordingKernel().kernel)
  return battle
}

const instance = (battle: Battle, key: string) => battle.member(key).equipmentInstances[0]!
const cd = (battle: Battle, key: string) => instance(battle, key).attackerState!('enemy1').lightConeConditionals!.kingsEntertainment
const injected = (battle: Battle, key: string) => instance(battle, key).attackerState!('enemy1').injectedBuffs ?? []

let serial = 100
function turn(battle: Battle, unit: string, phases: ('turnStart' | 'turnEnd')[] = ['turnStart', 'turnEnd']) {
  const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
  for (const phase of phases) battle.timeline.modifiers.tick(info, phase)
}

/** An Ultimate of `key` that spends `spend` (then gains `gain`) before it attacks; returns the buffs priced on the hit. */
function ultimate(battle: Battle, key: string, spend: number, gain = 0) {
  let seen: ReturnType<typeof injected> = []
  battle.performAction(key, 'ultimate', 'ultimate', () => {
    battle.party.setEnergy(key, battle.party.get(key).energy - spend)
    battle.party.gainEnergy(key, gain)
    seen = injected(battle, key)
  })
  return seen
}

describe('I Am As You Behold', () => {
  it('Energy Regeneration Rate by superimposition, on top of the build', () => {
    for (const [level, rate] of [[1, 0.1], [2, 0.125], [3, 0.15], [4, 0.175], [5, 0.2]] as const) {
      expect(setup([wearer('a', { level, energyRegen: 0.05 })]).party.get('a').energyRegen).toBeCloseTo(0.05 + rate, 12)
    }
  })

  it("King's Entertainment from the start, for 3 of the wearer's turns, counted at their end", () => {
    const b = setup([wearer('a'), wearer('b', { path: 'Harmony' })])
    expect(cd(b, 'a')).toBe(true)
    expect(b.timeline.modifiers.get('a', MOD('a'))!.duration!.tick).toBe('turnEnd')
    turn(b, 'a')
    turn(b, 'a')
    turn(b, 'b')
    turn(b, 'a', ['turnStart'])
    expect(cd(b, 'a')).toBe(true)
    turn(b, 'a', ['turnEnd'])
    expect(cd(b, 'a')).toBe(false)
  })

  it('the Ultimate renews it, before its damage', () => {
    const b = setup([wearer('a')])
    for (let i = 0; i < 3; i++) turn(b, 'a')
    let during: unknown
    b.performAction('a', 'ultimate', 'ultimate', () => {
      during = cd(b, 'a')
    })
    expect([during, cd(b, 'a')]).toEqual([true, true])
  })

  it('reaches teammates through the same switch', () => {
    const b = setup([wearer('a')])
    expect(instance(b, 'a').teammateState!(b.member('a'), 'enemy1').lightConeConditionals).toEqual({ kingsEntertainment: true })
  })

  it('Ultimate DMG by the energy consumed, capped, only during the Ultimate', () => {
    const b = setup([wearer('a')])
    b.party.setEnergy('a', 200)
    expect(injected(b, 'a')).toEqual([])
    const seen = ultimate(b, 'a', 200)
    expect(seen.map((x) => [x.stat, x.damageType, x.target])).toEqual([['DMG_PERCENT', 'ULT', 'self']])
    expect(seen[0]!.value).toBeCloseTo(0.4, 12)
    expect(injected(b, 'a')).toEqual([])
    b.party.setEnergy('a', 360)
    expect(ultimate(b, 'a', 360)[0]!.value).toBeCloseTo(0.72, 12)
  })

  it('a wearer that consumes more than 360 energy is held at the cap', () => {
    const b = setup([wearer('a', { maxEnergy: 500 })])
    b.party.setEnergy('a', 500)
    expect(ultimate(b, 'a', 500)[0]!.value).toBeCloseTo(0.72, 12)
  })

  it('counts energy gained during the Ultimate as not offsetting what was consumed', () => {
    const b = setup([wearer('a')])
    b.party.setEnergy('a', 200)
    expect(ultimate(b, 'a', 200, 50)[0]!.value).toBeCloseTo(0.4, 12)
  })

  it('cap and rate by superimposition; no boost for energy not spent', () => {
    const b = setup([wearer('a', { level: 5 })])
    b.party.setEnergy('a', 100)
    expect(ultimate(b, 'a', 100)[0]!.value).toBeCloseTo(0.4, 12)
    b.party.setEnergy('a', 360)
    expect(ultimate(b, 'a', 360)[0]!.value).toBeCloseTo(1.44, 12)
    expect(ultimate(b, 'a', 0)).toEqual([])
  })

  it("Fribbels' own Ultimate switch is always off", () => {
    const b = setup([wearer('a')])
    expect(instance(b, 'a').attackerState!('enemy1').lightConeConditionals!.ultimateEnergyDmgBoost).toBe(false)
  })

  it('does nothing for another path', () => {
    const b = setup([wearer('a', { path: 'Harmony' })])
    expect(b.party.get('a').energyRegen).toBe(0)
    expect(cd(b, 'a')).toBe(false)
    expect(instance(b, 'a').teammateState!(b.member('a'), 'enemy1').lightConeConditionals).toEqual({ kingsEntertainment: false })
  })

  it('two wearers: the higher superimposition supplies the CRIT DMG; the other takes over when it lapses', () => {
    const b = setup([wearer('a', { level: 1 }), wearer('b', { level: 3 })])
    expect([cd(b, 'a'), cd(b, 'b')]).toEqual([false, true])
    for (let i = 0; i < 3; i++) turn(b, 'b')
    expect([cd(b, 'a'), cd(b, 'b')]).toEqual([true, false])
    const tie = setup([wearer('a'), wearer('b')])
    expect([cd(tie, 'a'), cd(tie, 'b')]).toEqual([true, false])
  })
})

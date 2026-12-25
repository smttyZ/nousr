import { describe, expect, it } from 'vitest'
import { HimekoNova } from '../kits/himekoNova'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { AStarThatLightsTheNight } from './aStarThatLightsTheNight'
import type { LightConeModule } from './equipment'
import { battleOf, idle, instanceOf, memberOf, scriptedKit } from './setTestKit'

const hit = [{ damage: 1000, scaling: 1 }]

function setup() {
  const sails: unknown[] = []
  let battle!: ReturnType<typeof battleOf>
  // Records the stacks each hit is priced with.
  const kernel: DamageKernel = {
    actionDamage: (request) => {
      if (request.attacker.lightConeConditionals) sails.push(request.attacker.lightConeConditionals.sailStacks)
      return fakeResult({ BASIC: hit, ULT: hit, UNIQUE: hit, BREAK: [{ damage: 0 }] })
    },
  }
  const wearer = memberOf('1510', HimekoNova)
  wearer.equipment = { lightCone: AStarThatLightsTheNight as LightConeModule, sets: [] }
  wearer.kit = HimekoNova
  battle = battleOf([wearer, memberOf('a', scriptedKit('a'))], [idle('1510'), idle('a')], kernel)
  const me = instanceOf(battle, '1510', 0)
  const stacks = () => me.attackerState!('enemy1' as never)!.lightConeConditionals!.sailStacks
  const use = (name: string) => battle.member('1510').instance.actions[name]!.use()
  const energy = () => battle.party.get('1510').energy
  return { battle, sails, stacks, use, energy }
}


describe('A Star That Lights the Night (23060)', () => {
  it('no Sail before an Assist Skill; a Basic ATK gives none', () => {
    const t = setup()
    t.use('basic')
    expect(t.stacks()).toBe(0)
    expect(t.sails.at(-1)).toBe(0)
  })

  it('an Assist Skill gives 6 Energy and a stack, is priced with it, and stacks to 3', () => {
    const t = setup()
    const before = t.energy()
    t.use('assist')
    expect(t.energy() - before).toBe(18 + 6)
    expect(t.stacks()).toBe(1)
    expect(t.sails.at(-1)).toBe(1)
    t.use('assist')
    expect(t.sails.at(-1)).toBe(2)
    t.use('assist')
    t.use('assist')
    expect(t.stacks()).toBe(3)
    expect(t.battle.timeline.modifiers.get('1510', 'lightcone.23060.sail:1510')!.stacks).toBe(3)
    expect(t.sails.at(-1)).toBe(3)
    t.use('basic')
    expect(t.sails.at(-1)).toBe(3)
  })

  it('lasts 2 of the wearer turns, counted at turn end, not the one it is gained in', () => {
    const at: [number, unknown][] = []
    let battle!: ReturnType<typeof battleOf>
    const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: hit, ULT: hit, UNIQUE: hit, BREAK: [{ damage: 0 }] }) }
    const wearer = memberOf('1510', HimekoNova)
    wearer.equipment = { lightCone: AStarThatLightsTheNight as LightConeModule, sets: [] }
    battle = battleOf(
      [wearer],
      [{ unit: '1510', use: 'assist', when: [{ what: '1510.assist_buff', is: false }] }, idle('1510')],
      kernel,
      { cycles: 3 },
    )
    let turns = 0
    // Read at each action, after any countdown at the turn's start.
    battle.timeline.bus.on('actionUsed', () => {
      turns += 1
      at.push([turns, instanceOf(battle, '1510', 0).attackerState!('enemy1' as never)!.lightConeConditionals!.sailStacks])
    })
    battle.run()
    // Gained in turn 1: up for the actions of turns 2 and 3, gone by turn 4.
    expect(at.slice(0, 4)).toEqual([[1, 1], [2, 1], [3, 1], [4, 0]])
  })
})

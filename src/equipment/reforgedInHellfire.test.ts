import { describe, expect, it } from 'vitest'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { TurnInfo } from '../engine'
import { PURGATORY, ReforgedInHellfire } from './reforgedInHellfire'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import type { MemberSetup } from '../battle/battle'

const ID = `${PURGATORY}:a`

function setup(characterId = 'a', kernel: DamageKernel = recordingKernel().kernel) {
  const a: MemberSetup = { ...memberOf('a', scriptedKit('a', [], 100)), equipment: { lightCone: ReforgedInHellfire, sets: [] } }
  a.kernel = { ...a.kernel, unit: { ...a.kernel.unit, characterId } }
  const battle = battleOf([a, memberOf('b', scriptedKit('b'))], [idle('a'), idle('b')], kernel, { enemyCount: 3, start: { energy: 0, skillPoints: 3, techniques: false } })
  const instance = battle.member('a').equipmentInstances[0]!
  const attack = (ability: string) =>
    battle.performAction('a', 'x', 'skill', () => battle.attack({ attacker: 'a', ability, parts: [{ shape: 'single', scaling: 1, hit: 0 }] }))
  const has = () => battle.enemies.ids.map((id) => battle.presence(id, ID))
  let serial = 0
  const tick = (unit: string, phase: 'turnStart' | 'turnEnd') => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    if (phase === 'turnStart') battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, phase)
  }
  return { battle, instance, attack, has, tick }
}

describe('Reforged in Hellfire', () => {
  it('20 fixed energy at the wearer\'s first turn start only', () => {
    const t = setup()
    t.tick('b', 'turnStart')
    expect(t.battle.party.get('a').energy).toBe(0)
    t.tick('a', 'turnStart')
    expect(t.battle.party.get('a').energy).toBe(20)
    t.tick('a', 'turnStart')
    expect(t.battle.party.get('a').energy).toBe(20)
  })

  it('a Skill attack puts Purgatory on the target; a Basic does not', () => {
    const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], SKILL: [{ damage: 1, scaling: 1 }] }) }
    const t = setup('a', kernel)
    t.attack('BASIC')
    expect(t.has()).toEqual([0, 0, 0])
    t.attack('SKILL')
    expect(t.has()).toEqual([0, 1, 0])
  })

  it('lasts two of the enemy\'s turns, counted at their end', () => {
    const t = setup()
    t.attack('SKILL')
    t.tick('enemy2', 'turnEnd')
    t.tick('enemy2', 'turnStart')
    expect(t.has()).toEqual([0, 1, 0])
    t.tick('enemy2', 'turnEnd')
    expect(t.has()).toEqual([0, 0, 0])
  })

  it('a \'FUA\' attack is a Skill only for Mortenax Blade', () => {
    const other = setup('a')
    other.attack('FUA')
    expect(other.has()).toEqual([0, 0, 0])
    const mortenax = setup('1507')
    mortenax.attack('FUA')
    expect(mortenax.has()).toEqual([0, 1, 0])
  })

  it('the switch is read per enemy, for the wearer and teammates', () => {
    const t = setup()
    t.attack('SKILL')
    const b = t.battle.member('b')
    expect(t.instance.attackerState!('enemy2').lightConeConditionals).toEqual({ purgatoryState: true })
    expect(t.instance.attackerState!('enemy1').lightConeConditionals).toEqual({ purgatoryState: false })
    expect(t.instance.teammateState!(b, 'enemy2').lightConeConditionals).toEqual({ purgatoryState: true })
    expect(t.instance.teammateState!(b, 'enemy3').lightConeConditionals).toEqual({ purgatoryState: false })
  })
})

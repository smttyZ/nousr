import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import { SUPER_BREAK_ABILITY } from '../kernel/types'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { SHADOWED_SPD, ShadowedByNight } from './shadowedByNight'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const Plain: Kit = {
  characterId: 'wearer',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: () => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BREAK: [{ damage: 500 }] }) }

function setup(superimposition = 1) {
  const member = (key: string, equip: boolean): MemberSetup => ({
    key,
    kit: Plain,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'wearer', lightConeId: '21047', eidolon: 0, superimposition }, build: noBuild },
    ...(equip && { equipment: { lightCone: ShadowedByNight, sets: [] } }),
  })
  const battle = new Battle({
    members: [member('w', true), member('other', false)],
    policy: [{ unit: 'w', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel,
  })
  const buff = () => battle.timeline.modifiers.get('w', `${SHADOWED_SPD}:w`)
  const drop = () => battle.timeline.modifiers.remove('w', `${SHADOWED_SPD}:w`)
  const bus = battle.timeline.bus
  const start = () => bus.emit('battleStart', { at: 0 })
  const hit = (ability: string, attacker = 'w', damage = 100) =>
    bus.emit('damageDealt', { attacker, enemy: battle.primary, ability, scaling: 0, damage, chance: 1, at: 0, cycle: 1 })
  const turn = (unit: string) => bus.emit('turnStart', { unit, serial: 1, index: 1, at: 0, cycle: 1 })
  const state = () => battle.member('w').equipmentInstances[0]!.attackerState!(battle.primary).lightConeConditionals
  return { battle, buff, drop, start, hit, turn, state }
}

describe('Shadowed by Night', () => {
  it('is light cone 21047', () => {
    expect(ShadowedByNight).toMatchObject({ kind: 'lightCone', id: '21047', name: 'Shadowed by Night' })
  })

  it.each([[1, 0.08], [2, 0.09], [3, 0.1], [4, 0.11], [5, 0.12]])('S%i: entering battle gives %f SPD for 2 turns, counted at turn end', (s, spd) => {
    const t = setup(s)
    expect(t.buff()).toBeUndefined()
    expect(t.state()).toEqual({ spdBuff: false })
    t.start()
    expect(t.buff()).toMatchObject({ spdPct: spd, duration: { turns: 2, tick: 'turnEnd' } })
    expect(t.state()).toEqual({ spdBuff: true })
  })

  it('Break and Super Break DMG of the wearer give it; other damage, other members and 0 damage do not', () => {
    for (const ability of ['BREAK', SUPER_BREAK_ABILITY]) {
      const t = setup()
      t.hit(ability)
      expect(t.buff()).toBeDefined()
    }
    const t = setup()
    t.hit('BASIC')
    t.hit('BREAK', 'other')
    t.hit('BREAK', 'w', 0)
    expect(t.buff()).toBeUndefined()
  })

  it('once per turn of the wearer; another unit\'s turn does not reset it', () => {
    const t = setup()
    t.hit('BREAK')
    t.drop()
    t.hit('BREAK')
    expect(t.buff()).toBeUndefined()
    t.turn('other')
    t.hit('BREAK')
    expect(t.buff()).toBeUndefined()
    t.turn('w')
    t.hit('BREAK')
    expect(t.buff()).toBeDefined()
  })

  it('the buff on entering battle does not use up the turn\'s trigger', () => {
    const t = setup()
    t.start()
    t.drop()
    t.hit('BREAK')
    expect(t.buff()).toBeDefined()
  })
})

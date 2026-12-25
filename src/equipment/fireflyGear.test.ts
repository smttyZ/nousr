import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { EngineEvents } from '../engine'
import type { Element } from '../scenario/types'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import { SUPER_BREAK_ABILITY } from '../kernel/types'
import type { DamageKernel } from '../kernel/types'
import { Firefly } from '../kits/firefly'
import { ForgeOfTheKalpagniLantern } from './forgeOfTheKalpagniLantern'
import { IronCavalryAgainstTheScourge } from './ironCavalryAgainstTheScourge'
import { ROUTED, WhereaboutsShouldDreamsRest } from './whereaboutsShouldDreamsRest'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const me = 'firefly'

const kernel: DamageKernel = {
  actionDamage(request) {
    const flat = [{ damage: 1000, scaling: 1 }]
    return fakeResult(
      { BASIC: flat, SKILL: flat, BREAK: [{ damage: 500 }], ...(request.superBreak && { [SUPER_BREAK_ABILITY]: [{ damage: 100 }] }) },
      { ...ZERO_STATS, BE: 2, HP: 1_000_000 },
    )
  },
}

function setup(options: { toughness?: number, weaknesses?: 'all' | Element[] } = {}) {
  const battle = new Battle({
    members: [{
      key: me,
      kit: Firefly,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 104 },
      kernel: { unit: { characterId: '1310b1', lightConeId: '23025', eidolon: 0, superimposition: 1 }, build: noBuild },
      equipment: {
        lightCone: WhereaboutsShouldDreamsRest,
        sets: [{ module: IronCavalryAgainstTheScourge, pieces: 4 }, { module: ForgeOfTheKalpagniLantern, pieces: 2 }],
      },
    }],
    policy: [],
    profile: { ...profile, toughness: options.toughness ?? 100_000 },
    enemyCount: 1,
    weaknesses: options.weaknesses ?? 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const use = (name: 'basic' | 'ultimate') => battle.member(me).instance.actions[name]!.use()
  const routed = () => battle.timeline.modifiers.has('enemy1', ROUTED)
  const turn = (when: 'turnStart' | 'turnEnd', serial: number) =>
    battle.timeline.modifiers.tick({ unit: 'enemy1', serial, index: 1, at: 0, cycle: 1 }, when)
  return { battle, dealt, use, routed, turn }
}

const equipmentState = (t: ReturnType<typeof setup>) => t.battle.member(me)

describe('Whereabouts Should Dreams Rest', () => {
  it('a hit that deals no Break DMG inflicts nothing', () => {
    const t = setup()
    t.use('basic')
    expect(t.routed()).toBe(false)
  })

  it('a Weakness Break inflicts Routed: SPD -20%, a debuff, 2 of the enemy\'s turns counted at their end', () => {
    const t = setup({ toughness: 30 })
    t.use('basic')
    expect(t.routed()).toBe(true)
    expect(t.battle.timeline.spd('enemy1')).toBeCloseTo(profile.spd * 0.8, 6)
    expect(t.battle.debuffCount('enemy1')).toBeGreaterThanOrEqual(1)
    t.turn('turnStart', 1)
    t.turn('turnStart', 2)
    expect(t.routed()).toBe(true)
    t.turn('turnEnd', 3)
    expect(t.routed()).toBe(true)
    t.turn('turnEnd', 4)
    expect(t.routed()).toBe(false)
  })

  it('Super Break DMG inflicts it again', () => {
    const t = setup({ toughness: 45 })
    t.battle.party.setEnergy(me, 240)
    t.use('ultimate')
    t.use('basic')
    t.use('basic')
    t.turn('turnEnd', 1)
    t.turn('turnEnd', 2)
    expect(t.routed()).toBe(false)
    const from = t.dealt.length
    t.use('basic')
    expect(t.dealt.slice(from).map((d) => d.ability)).toContain(SUPER_BREAK_ABILITY)
    expect(t.routed()).toBe(true)
  })

  it('switches Fribbels\' all-damage Routed bonus off', () => {
    const t = setup()
    const module = WhereaboutsShouldDreamsRest.create(t.battle, equipmentState(t))
    expect(module.attackerState!('enemy1').lightConeConditionals).toEqual({ routedVulnerability: false })
  })
})

describe('Forge of the Kalpagni Lantern', () => {
  it('its Break Effect is on exactly when Fire is a weakness', () => {
    for (const [weaknesses, on] of [['all', true], [['Fire'], true], [['Ice', 'Fire'], true], [['Ice'], false], [[], false]] as const) {
      const t = setup({ weaknesses: weaknesses as 'all' | Element[] })
      const module = ForgeOfTheKalpagniLantern.create(t.battle, equipmentState(t), 2)
      expect(module.attackerState!('enemy1').setConditionals).toEqual({ 'Forge of the Kalpagni Lantern': on })
    }
  })
})

describe('Iron Cavalry Against the Scourge', () => {
  it('gives Super Break DMG 10% DEF ignore from 150% Break Effect, with 4 pieces, once an action has started', () => {
    const t = setup()
    const started = () => t.battle.timeline.bus.emit('actionStarted', { actor: me, action: 'x', kind: 'basic', followUp: false })
    let be = 1.5
    t.battle.combatStats = () => ({ ...ZERO_STATS, BE: be })
    const four = IronCavalryAgainstTheScourge.create(t.battle, equipmentState(t), 4)
    const two = IronCavalryAgainstTheScourge.create(t.battle, equipmentState(t), 2)
    expect(four.attackerState!('enemy1')).toEqual({})
    started()
    expect(four.attackerState!('enemy1').injectedBuffs).toMatchObject([{ stat: 'DEF_PEN', value: 0.1, damageType: 'SUPER_BREAK' }])
    expect(two.attackerState).toBeUndefined()
    be = 1.49
    started()
    expect(four.attackerState!('enemy1')).toEqual({})
  })
})

describe('the two sets', () => {
  it('name the game\'s set ids', () => {
    expect([IronCavalryAgainstTheScourge.setId, IronCavalryAgainstTheScourge.type]).toEqual(['119', 'relic'])
    expect([ForgeOfTheKalpagniLantern.setId, ForgeOfTheKalpagniLantern.type]).toEqual(['316', 'ornament'])
  })
})

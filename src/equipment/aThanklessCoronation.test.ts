import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { AThanklessCoronation, thanklessCoronationModifierId } from './aThanklessCoronation'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }] }) }
const id = thanklessCoronationModifierId('w')

function setup(maxEnergy: number) {
  const Wearer: Kit = {
    characterId: 'w',
    path: 'Destruction',
    element: 'Wind',
    maxEnergy,
    create: (battle, self) => {
      const act = (kind: 'basic' | 'ultimate') => ({
        kind,
        canUse: () => true,
        use: () => battle.performAction(self.key, kind, kind, () => {
          if (kind === 'ultimate') battle.party.setEnergy(self.key, 0)
        }),
      })
      return { actions: { basic: act('basic'), ultimate: act('ultimate') }, attackerState: () => ({}), teammateState: () => ({}) }
    },
  }
  const member: MemberSetup = {
    key: 'w',
    kit: Wearer,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 3000, def: 1000, baseSpd: 100, energyRegen: 0.5 },
    kernel: { unit: { characterId: 'w', lightConeId: '23045', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({ members: [member], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel })
  const equipment = AThanklessCoronation.create(battle, battle.member('w'))
  const use = (kind: 'basic' | 'ultimate') => battle.member('w').instance.actions[kind]!.use()
  const state = () => equipment.attackerState!('enemy1').lightConeConditionals!
  const turn = (phase: 'turnStart' | 'turnEnd', serial: number) =>
    battle.timeline.modifiers.tick({ unit: 'w', serial, index: serial, at: 0, cycle: 1 }, phase)
  return { battle, use, state, turn }
}

describe('A Thankless Coronation', () => {
  it('both ATK switches are off until the Ultimate, on from its start', () => {
    const t = setup(360)
    t.use('basic')
    expect(t.state()).toEqual({ ultAtkBoost: false, energyAtkBuff: false })
    let during: unknown
    t.battle.timeline.bus.on('actionStarted', () => { during = t.battle.timeline.modifiers.has('w', id) }, { priority: -10 })
    t.use('ultimate')
    expect(during).toBe(true)
    expect(t.state()).toEqual({ ultAtkBoost: true, energyAtkBuff: true })
  })

  it('lasts 2 turns, counted at the end of the wearer\'s turns', () => {
    const t = setup(360)
    t.use('ultimate')
    t.turn('turnStart', 1)
    t.turn('turnEnd', 1)
    t.turn('turnStart', 2)
    expect(t.state().ultAtkBoost).toBe(true)
    t.turn('turnEnd', 2)
    expect(t.state().ultAtkBoost).toBe(false)
  })

  it('returns 10% of the maximum after the cost, not scaled by Energy Regeneration Rate', () => {
    const t = setup(360)
    t.use('ultimate')
    expect(t.battle.party.get('w').energy).toBeCloseTo(36, 9)
  })

  it('gives energy at a maximum of exactly 300, none below', () => {
    const at = setup(300)
    at.use('ultimate')
    expect(at.battle.party.get('w').energy).toBeCloseTo(30, 9)
    const below = setup(299)
    below.use('ultimate')
    expect(below.battle.party.get('w').energy).toBe(0)
  })
})

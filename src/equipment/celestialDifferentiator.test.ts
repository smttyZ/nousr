import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { CelestialDifferentiator, SET_NAME } from './celestialDifferentiator'

const profile = { ...loadEnemyProfile('generic-moc'), hp: 1e12 }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function setup(critDmg: number) {
  const stats = { CD: critDmg }
  const kernel: DamageKernel = {
    actionDamage: () => ({ ...fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }), stats: { ...fakeResult({}).stats, ...stats } }),
  }
  const kit: Kit = {
    characterId: 'wearer',
    path: 'Hunt',
    element: 'Quantum',
    maxEnergy: 0,
    create: (battle, self) => {
      const action = (name: string, kind: 'basic' | 'trigger', hits: boolean) => ({
        kind: 'basic' as const,
        canUse: () => true,
        use: () => battle.performAction(self.key, name, kind, () => {
          if (hits) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', hit: 0, scaling: 1 }] })
        }),
      })
      return {
        actions: { basic: action('basic', 'basic', true), buff: action('buff', 'basic', false), zone: action('zone', 'trigger', true) },
        attackerState: () => ({}),
        teammateState: () => ({}),
      }
    },
  }
  const member: MemberSetup = {
    key: 'w',
    kit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'wearer', lightConeId: '23001', eidolon: 0, superimposition: 1 }, build: noBuild },
    equipment: { lightCone: { kind: 'lightCone', id: '23001', name: 'none', create: () => ({}) }, sets: [{ module: CelestialDifferentiator, pieces: 2 }] },
  }
  const battle = new Battle({ members: [member], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 0, techniques: false }, kernel })
  const state = () => battle.member('w').equipmentInstances[1]!.attackerState!('enemy1')
  const rate = () => (state().injectedBuffs ?? []).reduce((n, b) => n + (b.stat === 'CRIT_RATE' ? b.value : 0), 0)
  const use = (name: string) => battle.member('w').instance.actions[name]!.use()
  const startTurn = () => battle.timeline.bus.emit('turnStart', { unit: 'w', serial: 1, index: 1, at: 0, cycle: 1 } as TurnInfo)
  return { battle, state, rate, use, startTurn }
}

describe('Celestial Differentiator', () => {
  it('keeps Fribbels\' own switch off', () => {
    expect(setup(2).state().setConditionals).toEqual({ [SET_NAME]: false })
  })

  it('gives CRIT Rate +60% at 120% CRIT DMG or more, until the first attack has ended', () => {
    const t = setup(1.2)
    t.startTurn()
    expect(t.rate()).toBeCloseTo(0.6, 12)
    let during = 0
    t.battle.timeline.bus.on('damageDealt', () => { during = t.rate() })
    t.use('basic')
    expect(during).toBeCloseTo(0.6, 12)
    expect(t.rate()).toBe(0)
    t.startTurn()
    expect(t.rate()).toBe(0)
  })

  it('gives nothing below 120%', () => {
    const t = setup(1.19)
    t.startTurn()
    expect(t.rate()).toBe(0)
  })

  it('stays through an action that attacks nothing and through a trigger', () => {
    const t = setup(1.5)
    t.use('buff')
    t.use('zone')
    expect(t.rate()).toBeCloseTo(0.6, 12)
    t.use('basic')
    expect(t.rate()).toBe(0)
  })
})

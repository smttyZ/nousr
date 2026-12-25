import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { NinjutsuInscriptionDazzlingEvilbreaker } from './ninjutsuInscriptionDazzlingEvilbreaker'

const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** A wearer whose actions do nothing but be of their kind. */
const kit: Kit = {
  characterId: 'x',
  path: 'Erudition',
  element: 'Imaginary',
  maxEnergy: 200,
  create: (battle, self) => ({
    actions: Object.fromEntries(
      (['basic', 'skill', 'ultimate'] as const).map((kind) => [
        kind,
        { kind, canUse: () => true, use: () => battle.performAction(self.key, kind, kind, () => {}) },
      ]),
    ),
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup(superimposition = 1) {
  const member = (key: string, equipped: boolean) => ({
    key,
    kit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'x', lightConeId: '23033', eidolon: 0, superimposition }, build: noBuild },
    ...(equipped && { equipment: { lightCone: NinjutsuInscriptionDazzlingEvilbreaker, sets: [] } }),
  })
  const battle = new Battle({
    members: [member('me', true), member('other', false)],
    policy: [],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: () => fakeResult({}) },
  })
  const advanced: number[] = []
  const advance = battle.timeline.advance.bind(battle.timeline)
  battle.timeline.advance = (unit, fraction) => {
    expect(unit).toBe('me')
    advanced.push(fraction)
    advance(unit, fraction)
  }
  const use = (kind: 'basic' | 'skill' | 'ultimate', who = 'me') => battle.member(who).instance.actions[kind]!.use()
  return { battle, advanced, use }
}

describe('Ninjutsu Inscription: Dazzling Evilbreaker', () => {
  it('30 to 40 energy at the start, to the wearer only', () => {
    for (const [s, energy] of [[1, 30], [2, 32.5], [3, 35], [4, 37.5], [5, 40]] as const) {
      const t = setup(s)
      expect(t.battle.party.get('me').energy).toBeCloseTo(energy, 9)
      expect(t.battle.party.get('other').energy).toBe(0)
    }
  })

  it('after an Ultimate, the second Basic ATK advances by 50% to 70%, once', () => {
    for (const [s, fraction] of [[1, 0.5], [2, 0.55], [3, 0.6], [4, 0.65], [5, 0.7]] as const) {
      const t = setup(s)
      t.use('ultimate')
      t.use('basic')
      expect(t.advanced).toEqual([])
      t.use('basic')
      expect(t.advanced).toEqual([fraction])
      t.use('basic')
      t.use('basic')
      expect(t.advanced).toEqual([fraction])
    }
  })

  it('nothing without an Ultimate first', () => {
    const t = setup()
    for (let i = 0; i < 4; i += 1) t.use('basic')
    expect(t.advanced).toEqual([])
  })

  it('an Ultimate resets the count', () => {
    const t = setup()
    t.use('ultimate')
    t.use('basic')
    t.use('ultimate')
    t.use('basic')
    expect(t.advanced).toEqual([])
    t.use('basic')
    expect(t.advanced).toEqual([0.5])
  })

  it('counts only the wearer\'s Basic ATKs', () => {
    const t = setup()
    t.use('ultimate')
    t.use('basic')
    t.use('skill')
    t.use('basic', 'other')
    expect(t.advanced).toEqual([])
    t.use('basic')
    expect(t.advanced).toEqual([0.5])
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => setup(6)).toThrow(/superimposition/)
  })
})

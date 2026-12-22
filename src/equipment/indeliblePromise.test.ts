import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { IndeliblePromise } from './indeliblePromise'

const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const plain: Kit = {
  characterId: 'plain',
  path: 'Destruction',
  element: 'Ice',
  maxEnergy: 100,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
}

function setup() {
  const battle = new Battle({
    members: ['me', 'a'].map((key) => ({
      key,
      kit: plain,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
      kernel: { unit: { characterId: key, lightConeId: '21042', eidolon: 0, superimposition: 1 }, build: noBuild },
      ...(key === 'me' && { equipment: { lightCone: IndeliblePromise, sets: [] } }),
    })),
    policy: [],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: () => fakeResult({}) },
  })
  const instance = battle.member('me').equipment
  const act = (who: string, kind: 'basic' | 'ultimate') => battle.performAction(who, kind, kind, () => {})
  let serial = 0
  const turn = (body: () => void = () => {}) => {
    const info: TurnInfo = { unit: 'me', serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.modifiers.tick(info, 'turnStart')
    body()
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const cr = () => battle.timeline.modifiers.has('me', 'lightcone.21042.cr')
  return { battle, instance, act, turn, cr }
}

describe('Indelible Promise', () => {
  it('is off until the wearer uses the Ultimate, and only the wearer\'s', () => {
    const t = setup()
    expect(t.cr()).toBe(false)
    t.act('me', 'basic')
    t.act('a', 'ultimate')
    expect(t.cr()).toBe(false)
    t.act('me', 'ultimate')
    expect(t.cr()).toBe(true)
  })

  it('lasts 2 of the wearer\'s turns, counted at their end', () => {
    const t = setup()
    t.act('me', 'ultimate')
    t.turn()
    expect(t.cr()).toBe(true)
    t.turn(() => expect(t.cr()).toBe(true))
    expect(t.cr()).toBe(false)
  })
})

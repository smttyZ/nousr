import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import type { SetPieces } from './equipment'
import { ThiefOfShootingMeteor } from './thiefOfShootingMeteor'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const plain: Kit = {
  characterId: 'plain',
  path: 'Nihility',
  element: 'Fire',
  maxEnergy: 100,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
}

function setup(pieces: SetPieces, energyRegen = 0) {
  const battle = new Battle({
    members: ['me', 'a'].map((key) => ({
      key,
      kit: plain,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e6, def: 1000, baseSpd: 100, energyRegen },
      kernel: { unit: { characterId: key, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
      ...(key === 'me' && {
        equipment: {
          lightCone: { kind: 'lightCone' as const, id: 'none', name: 'none', create: () => ({}) },
          sets: [{ module: ThiefOfShootingMeteor, pieces }],
        },
      }),
    })),
    policy: [],
    profile: { ...profile, toughness: 30 },
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], BREAK: [{ damage: 1 }] }) },
  })
  const hit = (who: string, target: string) =>
    battle.attack({ attacker: who, ability: 'BASIC', parts: [{ shape: 'single', target, scaling: 1, hit: 0, toughness: 30 }] })
  const energy = (who: string) => battle.party.get(who).energy
  return { battle, hit, energy }
}

describe('Thief of Shooting Meteor', () => {
  it('4 pieces: 3 energy each time the wearer breaks an enemy, not when someone else does', () => {
    const t = setup(4)
    t.hit('a', 'enemy1')
    expect(t.energy('me')).toBe(0)
    t.hit('me', 'enemy2')
    expect(t.energy('me')).toBe(3)
    t.hit('me', 'enemy2')
    expect(t.energy('me')).toBe(3)
    t.hit('me', 'enemy3')
    expect(t.energy('me')).toBe(6)
    expect(t.energy('a')).toBe(0)
  })

  it('is scaled by Energy Regeneration Rate; 2 pieces give nothing', () => {
    const t = setup(4, 0.5)
    t.hit('me', 'enemy1')
    expect(t.energy('me')).toBe(4.5)
    const two = setup(2)
    two.hit('me', 'enemy1')
    expect(two.energy('me')).toBe(0)
  })
})

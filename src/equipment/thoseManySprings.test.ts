import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { PrisonerInDeepConfinement } from './prisonerInDeepConfinement'
import { CORNERED, ThoseManySprings, UNARMORED } from './thoseManySprings'

/** A wearer with a Basic ATK on the primary (with or without a DoT of the given id) and a follow-up. */
const DOT = 'test.burn'

const wearerKit = (dot: () => string | undefined): Kit => ({
  characterId: 'w',
  path: 'Nihility',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => {
    const strike = (kind: 'basic' | 'followUp', ability: string) => () =>
      battle.performAction(self.key, kind, kind, () => {
        battle.attack({ attacker: self.key, ability, parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        const id = dot()
        if (id !== undefined) battle.applyDebuff({ id, target: battle.primary, source: self.key })
      })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: strike('basic', 'BASIC') },
        followUp: { kind: 'skill', canUse: () => true, use: strike('followUp', 'FUA') },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

function setup(dot?: string) {
  let current = dot
  const members: MemberSetup[] = [{
    key: 'w',
    kit: wearerKit(() => current),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1000, def: 1000, baseSpd: 1 },
    kernel: { unit: { characterId: 'w', lightConeId: '23029', eidolon: 0, superimposition: 1 }, build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} } },
    equipment: { lightCone: ThoseManySprings, sets: [{ module: PrisonerInDeepConfinement, pieces: 4 }] },
  }]
  const requests: unknown[] = []
  const battle = new Battle({
    members,
    policy: [],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel: {
      actionDamage(request) {
        requests.push(request)
        return fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], FUA: [{ damage: 1, scaling: 1 }] })
      },
    },
  })
  // DoTs from two sources a kit would define, to put on the enemy by hand.
  for (const by of ['w', 'a', 'c', 'd']) battle.dots.define(`${DOT}:${by}`, { types: ['burn'] })
  battle.dots.define('other.shock:b', { types: ['shock'] })
  const use = (name = 'basic') => battle.member('w').instance.actions[name]!.use()
  const has = (id: string) => battle.timeline.modifiers.has('enemy1', `${id}:w`)
  const state = () => battle.member('w').equipmentInstances
  const lc = () => state()[0]!.attackerState!('enemy1').lightConeConditionals
  const prisoner = () => state()[1]!.attackerState!('enemy1').setConditionals
  let serial = 0
  const enemyTurn = () => battle.timeline.modifiers.tick({ unit: 'enemy1', serial: ++serial, index: serial, at: 0, cycle: 1 }, 'turnEnd')
  return { battle, use, has, lc, prisoner, enemyTurn, requests, setDot: (id?: string) => (current = id) }
}

describe('Those Many Springs', () => {
  it('Unarmored for 2 turns after an attack, recorded as a debuff of the action', () => {
    const t = setup()
    const debuffed: string[][] = []
    t.battle.timeline.bus.on('actionUsed', (a) => debuffed.push(a.debuffed))
    expect(t.lc()).toEqual({ unarmoredVulnerability: false, corneredVulnerability: false })
    t.use()
    expect(debuffed).toEqual([['enemy1']])
    expect([t.has(UNARMORED), t.has(CORNERED)]).toEqual([true, false])
    expect(t.lc()).toEqual({ unarmoredVulnerability: true, corneredVulnerability: false })
    t.enemyTurn()
    expect(t.has(UNARMORED)).toBe(true)
    t.enemyTurn()
    expect(t.has(UNARMORED)).toBe(false)
  })

  it('upgrades to Cornered when the same attack leaves the wearer\'s DoT; Cornered is not refreshed, then comes again', () => {
    const t = setup(`${DOT}:w`)
    t.use()
    expect([t.has(UNARMORED), t.has(CORNERED)]).toEqual([false, true])
    expect(t.lc()).toEqual({ unarmoredVulnerability: true, corneredVulnerability: true })
    t.enemyTurn()
    t.use()
    expect(t.has(UNARMORED)).toBe(false)
    t.enemyTurn()
    expect(t.has(CORNERED)).toBe(false)
    t.use()
    expect(t.has(CORNERED)).toBe(true)
  })

  it('another unit\'s DoT does not upgrade it', () => {
    const t = setup()
    t.battle.timeline.modifiers.apply({ id: `${DOT}:other`, target: 'enemy1', source: 'other', debuff: true })
    t.use()
    expect([t.has(UNARMORED), t.has(CORNERED)]).toEqual([true, false])
  })

  it('a follow-up attack neither inflicts it nor upgrades', () => {
    const t = setup()
    t.use('followUp')
    expect(t.has(UNARMORED)).toBe(false)
    t.use()
    t.setDot(`${DOT}:w`)
    t.use('followUp')
    expect([t.has(UNARMORED), t.has(CORNERED)]).toEqual([true, false])
  })

  it('a teammate gets the same switches', () => {
    const t = setup()
    t.use()
    const own = t.battle.member('w')
    expect(own.equipmentInstances[0]!.teammateState!(own, 'enemy1').lightConeConditionals).toEqual(t.lc())
  })
})

describe('Prisoner in Deep Confinement', () => {
  it('counts the DoTs on the enemy, from anyone, up to 3; non-DoT debuffs do not count', () => {
    const t = setup()
    const count = () => t.prisoner()!['Prisoner in Deep Confinement']
    const put = (id: string) => t.battle.timeline.modifiers.apply({ id, target: 'enemy1', source: 'x', debuff: true })
    expect(count()).toBe(0)
    put('something.else:x')
    expect(count()).toBe(0)
    put(`${DOT}:a`)
    expect(count()).toBe(1)
    put('other.shock:b')
    expect(count()).toBe(2)
    put(`${DOT}:c`)
    put(`${DOT}:d`)
    expect(count()).toBe(3)
  })

  it('2 pieces supply nothing', () => {
    const t = setup()
    expect(PrisonerInDeepConfinement.create(t.battle, t.battle.member('w'), 2)).toEqual({})
  })
})

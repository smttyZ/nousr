import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { FlameOfBloodBlazeMyPath } from './flameOfBloodBlazeMyPath'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Each action attacks; `seen` records the wearer's HP at that moment. */
const kit = (seen: number[]): Kit => ({
  characterId: 'wearer',
  path: 'Destruction',
  element: 'Imaginary',
  maxEnergy: 0,
  create: (battle, self) => {
    const act = (kind: 'basic' | 'skill' | 'ultimate' | 'followUp') => () =>
      battle.performAction(self.key, kind, kind, () => {
        seen.push(battle.party.get(self.key).hp)
        battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
      })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic') },
        skill: { kind: 'skill', canUse: () => true, use: act('skill') },
        ultimate: { kind: 'ultimate', canUse: () => true, use: act('ultimate') },
        followUp: { kind: 'skill', canUse: () => true, use: act('followUp') },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

function setup(superimposition = 1) {
  const requests: DamageRequest[] = []
  const seen: number[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })
    },
  }
  const wearer: MemberSetup = {
    key: 'w',
    kit: kit(seen),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 10_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'wearer', lightConeId: '23039', eidolon: 0, superimposition }, build: noBuild },
    equipment: { lightCone: FlameOfBloodBlazeMyPath, sets: [] },
  }
  const battle = new Battle({ members: [wearer], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel })
  let on: unknown
  battle.timeline.bus.on('damageDealt', () => {
    on = battle.member('w').equipmentInstances[0]!.attackerState!('enemy1').lightConeConditionals!.skillUltDmgBoost
  })
  const use = (name: string) => {
    battle.member('w').instance.actions[name]!.use()
    return on
  }
  const hp = () => battle.party.get('w').hp
  return { battle, use, hp, seen, requests }
}

describe('Flame of Blood, Blaze My Path', () => {
  it('Skill and Ultimate: the HP goes before the ability, and the boost is on for that action only', () => {
    const t = setup()
    expect(t.use('skill')).toBe(true)
    expect(t.seen).toEqual([9400])
    expect(t.use('basic')).toBe(false)
    expect(t.use('ultimate')).toBe(true)
    expect(t.use('followUp')).toBe(false)
    expect(t.hp()).toBe(8800)
  })

  it('6 / 6.5 / 7 / 7.5 / 8% by superimposition', () => {
    ;[600, 650, 700, 750, 800].forEach((cost, i) => {
      const t = setup(i + 1)
      t.use('skill')
      expect(t.hp()).toBeCloseTo(10_000 - cost, 9)
    })
  })

  it('never below 1 HP', () => {
    const t = setup()
    t.battle.party.consumeHp('w', 9800)
    t.use('skill')
    expect(t.hp()).toBe(1)
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => setup(6)).toThrow(/superimposition/)
  })
})

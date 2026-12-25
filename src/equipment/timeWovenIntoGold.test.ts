import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { TimeWovenIntoGold } from './timeWovenIntoGold'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const MEMO = 'w.memo'

const wearerKit: Kit = {
  characterId: 'wearer',
  path: 'Remembrance',
  element: 'Wind',
  maxEnergy: 0,
  create: (battle, self) => {
    const hit = (actor: string) => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => hit(self.key)) },
        skill: {
          kind: 'skill',
          canUse: () => true,
          use: () =>
            battle.performAction(self.key, 'skill', 'skill', () => {
              if (battle.memospritesOf(self.key).length === 0) {
                battle.addMemosprite({ id: MEMO, owner: self.key, name: 'x', maxHp: 1000, baseAggro: 4, baseSpd: 100, takeTurn: () => {} })
              }
            }),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function setup() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = { actionDamage: (r) => (requests.push(r), fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })) }
  const member: MemberSetup = {
    key: 'w', kit: wearerKit, eidolon: 0, affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'wearer', lightConeId: '23036', eidolon: 0, superimposition: 1 }, build: noBuild },
    equipment: { lightCone: TimeWovenIntoGold, sets: [] },
  }
  const other: MemberSetup = { ...member, key: 'o', equipment: undefined as never }
  const battle = new Battle({
    members: [member, other], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
  })
  const use = (key: string, name: 'basic' | 'skill') => battle.member(key).instance.actions[name]!.use()
  /** The stacks the kernel is given for the wearer's next pricing. */
  const stacks = () => {
    use('w', 'basic')
    return requests.filter((r) => r.attacker.lightConeConditionals).at(-1)!.attacker.lightConeConditionals
  }
  const memoActs = (kind: 'skill' | 'trigger', attacks: boolean) =>
    battle.performAction(MEMO, 'memo', kind, () => {
      if (attacks) battle.attack({ attacker: 'w', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    })
  return { battle, use, stacks, memoActs }
}

describe('Time Woven Into Gold', () => {
  it('gains a stack after each attack of the wearer, not before it, up to 6', () => {
    const t = setup()
    expect(t.stacks()).toEqual({ brocadeStacks: 0, maxStacksBasicDmgBoost: true })
    expect(t.stacks()!.brocadeStacks).toBe(1)
    for (let i = 0; i < 10; i++) t.use('w', 'basic')
    expect(t.stacks()!.brocadeStacks).toBe(6)
  })

  it('counts the memosprite attacks, not its other actions, its triggers, or other characters', () => {
    const t = setup()
    t.use('w', 'skill')
    t.memoActs('skill', true)
    t.memoActs('skill', false)
    t.memoActs('trigger', true)
    t.use('o', 'basic')
    expect(t.stacks()!.brocadeStacks).toBe(1)
  })
})

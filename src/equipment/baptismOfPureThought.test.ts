import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { BaptismOfPureThought, DISPUTATION } from './baptismOfPureThought'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const Wearer: Kit = {
  characterId: 'wearer',
  path: 'Hunt',
  element: 'Imaginary',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
      ultimate: {
        kind: 'ultimate',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => battle.attack({ attacker: self.key, ability: 'ULT', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(structuredClone(request))
      return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], ULT: [{ damage: 1000, scaling: 1 }] })
    },
  }
  const member: MemberSetup = {
    key: 'w',
    kit: Wearer,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'wearer', lightConeId: '23020', eidolon: 0, superimposition: 1 }, build: noBuild },
    equipment: { lightCone: BaptismOfPureThought, sets: [] },
  }
  const battle = new Battle({
    members: [member],
    policy: [{ unit: 'w', use: 'basic', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel,
  })
  const [left, mid] = battle.enemies.ids as [string, string]
  const debuff = (enemy: string, n: number) => {
    for (let i = 0; i < n; i++) battle.applyDebuff({ id: `d${enemy}${i}`, target: enemy, source: 'w' })
  }
  const state = (enemy = mid) => battle.member('w').equipmentInstances[0]!.attackerState!(enemy).lightConeConditionals!
  const use = (name: string) => {
    requests.length = 0
    battle.member('w').instance.actions[name]!.use()
    return requests.at(-1)!.attacker.lightConeConditionals!
  }
  const disputation = () => battle.timeline.modifiers.get('w', `${DISPUTATION}:w`)
  return { battle, left, mid, debuff, state, use, disputation }
}

describe('Baptism of Pure Thought', () => {
  it('is light cone 23020', () => {
    expect(BaptismOfPureThought).toMatchObject({ kind: 'lightCone', id: '23020', name: 'Baptism of Pure Thought' })
  })

  it('counts the debuffs on the enemy being hit, at most 3', () => {
    const t = setup()
    expect(t.state().debuffCdStacks).toBe(0)
    t.debuff(t.mid, 2)
    expect(t.state().debuffCdStacks).toBe(2)
    expect(t.state(t.left).debuffCdStacks).toBe(0)
    t.debuff(t.mid, 5)
    expect(t.state().debuffCdStacks).toBe(3)
  })

  it('has no Disputation until an Ultimate, and a Basic ATK does not give it', () => {
    const t = setup()
    expect(t.use('basic').postUltBuff).toBe(false)
    expect(t.disputation()).toBeUndefined()
  })

  it('the Ultimate itself already has Disputation, which stays for 2 turns, counted at turn end', () => {
    const t = setup()
    expect(t.use('ultimate').postUltBuff).toBe(true)
    // The battle caches the kernel's answers, so read the module's state, not the last request.
    expect(t.state().postUltBuff).toBe(true)
    expect(t.disputation()).toMatchObject({ duration: { turns: 2, tick: 'turnEnd' } })
    expect(t.disputation()!.debuff ?? false).toBe(false)
  })

  it('goes off when the modifier is gone', () => {
    const t = setup()
    t.use('ultimate')
    t.battle.timeline.modifiers.remove('w', `${DISPUTATION}:w`)
    expect(t.state().postUltBuff).toBe(false)
  })
})

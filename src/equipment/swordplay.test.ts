import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { HitPart, MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { InTheNight } from './inTheNight'
import { MAX_STACKS, Swordplay } from './swordplay'

const profile = { ...loadEnemyProfile('generic-moc'), hp: 1e12 }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }),
}

function setup(module = Swordplay, path: Kit['path'] = 'Hunt') {
  let parts: HitPart[] = []
  const kit: Kit = {
    characterId: 'wearer',
    path,
    element: 'Quantum',
    maxEnergy: 0,
    create: (battle, self) => ({
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts })),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }),
  }
  const member: MemberSetup = {
    key: 'w',
    kit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'wearer', lightConeId: module.id, eidolon: 0, superimposition: 1 }, build: noBuild },
    equipment: { lightCone: module, sets: [] },
  }
  const battle = new Battle({ members: [member], policy: [], profile, enemyCount: 3, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 0, techniques: false }, kernel })
  const [a, b, c] = battle.enemies.ids as [string, string, string]
  const instance = battle.member('w').equipmentInstances[0]!
  const conditionals = (enemy: string) => instance.attackerState?.(enemy).lightConeConditionals
  const stacks = () => [a, b, c].map((e) => conditionals(e)?.sameTargetHitStacks)
  const attack = (...next: HitPart[]) => {
    parts = next
    battle.member('w').instance.actions.basic!.use()
  }
  const single = (target: string, hits = 1): HitPart => ({ shape: 'single', target, hit: 0, scaling: 1, ...(hits > 1 && { toughnessHits: Array.from({ length: hits }, () => 1 / hits) }) })
  return { a, b, c, stacks, attack, single, conditionals, instance }
}

describe('Swordplay', () => {
  it('starts at 0, not at Fribbels\' 5, and counts each hit on the same target up to 5', () => {
    const t = setup()
    expect(t.stacks()).toEqual([0, 0, 0])
    t.attack(t.single(t.a))
    expect(t.stacks()).toEqual([1, 0, 0])
    t.attack(t.single(t.a, 2))
    expect(t.stacks()).toEqual([3, 0, 0])
    t.attack(t.single(t.a, 4))
    expect(t.stacks()).toEqual([MAX_STACKS, 0, 0])
    expect(MAX_STACKS).toBe(5)
  })

  it('starts again on another target', () => {
    const t = setup()
    t.attack(t.single(t.a, 4))
    t.attack(t.single(t.b))
    expect(t.stacks()).toEqual([0, 1, 0])
    t.attack(t.single(t.a))
    expect(t.stacks()).toEqual([1, 0, 0])
  })

  it('an attack on several enemies leaves the last one in order with its own hits', () => {
    const t = setup()
    t.attack(t.single(t.c, 3))
    t.attack({ shape: 'aoe', hit: 0, scaling: 1 })
    expect(t.stacks()).toEqual([0, 0, 1])
  })

  it('does not count Additional DMG or a part with no multiple', () => {
    const t = setup()
    t.attack(t.single(t.a), { shape: 'single', target: t.a, hit: 0, scaling: 1, additional: true })
    expect(t.stacks()).toEqual([1, 0, 0])
    t.attack({ shape: 'single', target: t.b, hit: 0, scaling: 0 })
    expect(t.stacks()).toEqual([1, 0, 0])
  })

  it('gives a wearer of another Path nothing', () => {
    const t = setup(Swordplay, 'Destruction')
    t.attack(t.single(t.a, 4))
    expect(t.stacks()).toEqual([0, 0, 0])
  })
})

describe('In the Night', () => {
  it('leaves Fribbels\' own SPD switch on for The Hunt and turns it off for another Path', () => {
    const hunt = setup(InTheNight)
    expect(hunt.instance.attackerState?.(hunt.a)).toBeUndefined()
    const other = setup(InTheNight, 'Destruction')
    expect(other.conditionals(other.a)).toEqual({ spdScalingBuffs: false })
  })
})

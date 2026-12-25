import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { noBuild, noCone, policyOf, profile, scriptedKit } from './setTestKit'
import { WhatIsReal } from './whatIsReal'

function setup(superimposition = 1) {
  const kernel: DamageKernel = {
    actionDamage: () => {
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, BREAK: hit }, { ...ZERO_STATS, OHB: 0.5 })
    },
  }
  const member = (key: string, cone: boolean): MemberSetup => ({
    key,
    kit: scriptedKit(key),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 10_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: key, lightConeId: '21035', eidolon: 0, superimposition }, build: noBuild },
    equipment: { lightCone: cone ? WhatIsReal : noCone, sets: [] },
  })
  const battle = new Battle({
    members: [member('w', true), member('a', false)],
    policy: [...policyOf('w', []), ...policyOf('a', [])],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  battle.party.takeDamage('w', 8000, 'enemy1')
  battle.party.takeDamage('a', 8000, 'enemy1')
  const use = (who: string, action: 'basic' | 'skill' | 'ultimate') => battle.member(who).instance.actions[action]!.use()
  const hp = (who: string) => battle.party.get(who).hp
  return { battle, use, hp }
}

describe('What Is Real?', () => {
  it('heals the wearer after its Basic ATK for 2% to 4% Max HP + 800, with Outgoing Healing', () => {
    for (const [s, share] of [[1, 0.02], [2, 0.025], [3, 0.03], [4, 0.035], [5, 0.04]] as const) {
      const t = setup(s)
      t.use('w', 'basic')
      expect(t.hp('w')).toBeCloseTo(2000 + (share * 10_000 + 800) * 1.5, 6)
      expect(t.hp('a')).toBe(2000)
    }
  })

  it('does nothing on a Skill, an Ultimate or a teammate\'s Basic ATK', () => {
    const t = setup()
    t.use('w', 'skill')
    t.use('w', 'ultimate')
    t.use('a', 'basic')
    expect(t.hp('w')).toBe(2000)
    expect(t.hp('a')).toBe(2000)
  })
})

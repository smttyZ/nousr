import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { NeverForgetHerFlame } from './neverForgetHerFlame'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const BE: Record<string, number> = { me: 3, a: 1, b: 2 }

/** An ally that can implant a weakness (or leave another debuff) and use an "Ultimate". */
const plain: Kit = {
  characterId: 'plain',
  path: 'Nihility',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => {
    const act = (kind: 'basic' | 'ultimate', debuff?: string) => ({
      kind,
      canUse: () => true,
      use: () => battle.performAction(self.key, kind, kind, () => {
        if (debuff) battle.applyDebuff({ id: debuff, target: battle.primary, source: self.key })
      }),
    })
    return {
      actions: {
        basic: act('basic'),
        implant: act('basic', `theDahlia.wilt:${self.key}`),
        ultimate: act('ultimate', `theDahlia.wilt:${self.key}`),
        other: act('basic', 'something'),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function setup() {
  const member = (key: string): MemberSetup => ({
    key,
    kit: plain,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: key, lightConeId: key === 'me' ? '23050' : 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
    ...(key === 'me' && { equipment: { lightCone: NeverForgetHerFlame, sets: [] } }),
  })
  const battle = new Battle({
    members: ['me', 'a', 'b'].map(member),
    policy: [],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel: {
      actionDamage: (request) => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }] }, { ...ZERO_STATS, BE: BE[request.attacker.characterId]! }),
    },
  })
  const use = (action: string, who = 'me') => battle.member(who).instance.actions[action]!.use()
  const worn = battle.member('me').equipmentInstances[0]!
  const mine = () => worn.attackerState!(battle.primary)
  const given = (who: string) => worn.teammateState!(battle.member(who), battle.primary)
  return { battle, use, mine, given }
}

describe('Never Forget Her Flame', () => {
  it('1 Skill Point when the wearer implants a Weakness, once, reset by the wearer\'s Ultimate', () => {
    const t = setup()
    t.use('other')
    t.use('implant', 'a')
    expect(t.battle.skillPoints).toBe(0)
    t.use('implant')
    expect(t.battle.skillPoints).toBe(1)
    t.use('implant')
    expect(t.battle.skillPoints).toBe(1)
    // The Ultimate resets the count before its own implant.
    t.use('ultimate')
    expect(t.battle.skillPoints).toBe(2)
    t.use('ultimate', 'a')
    t.use('implant')
    expect(t.battle.skillPoints).toBe(2)
  })

  it('the Break DMG bonus: on for the wearer, and for the highest-BE teammate only', () => {
    const t = setup()
    t.use('other')
    expect(t.mine()).toEqual({ lightConeConditionals: { breakDmgBuff: true } })
    expect(t.given('b')).toEqual({ lightConeConditionals: { breakDmgBuff: true } })
    expect(t.given('a')).toEqual({ lightConeConditionals: { breakDmgBuff: false } })
  })

  it('nothing once the wearer is downed', () => {
    const t = setup()
    t.battle.party.takeDamage('me', 1e9, t.battle.primary)
    t.battle.applyDebuff({ id: 'theDahlia.wilt:me', target: t.battle.primary, source: 'me' })
    expect(t.battle.skillPoints).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { ThusBurnsTheDawn } from './thusBurnsTheDawn'

const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const Wearer: Kit = {
  characterId: 'w',
  path: 'Destruction',
  element: 'Physical',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
      ultimate: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup() {
  const member = (key: string) => ({
    key,
    kit: Wearer,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1000, def: 100, baseSpd: 100 },
    kernel: { unit: { characterId: 'w', lightConeId: '23044', eidolon: 0, superimposition: 1 }, build: noBuild },
    ...(key === 'w' && { equipment: { lightCone: ThusBurnsTheDawn, sets: [] } }),
  })
  const battle = new Battle({ members: [member('w'), member('o')], policy: [], profile: loadEnemyProfile('generic-moc'), enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel: { actionDamage: () => fakeResult({}) } })
  const conditionals = () => battle.member('w').equipmentInstances[0]!.attackerState!('enemy1').lightConeConditionals
  const act = (who: string, what: string) => battle.member(who).instance.actions[what]!.use()
  battle.timeline.suspend('enemy1')
  battle.timeline.suspend('o')
  return { battle, conditionals, act }
}

describe('Thus Burns the Dawn', () => {
  it('ignores DEF always; Blazing Sun only after the wearer\'s own Ultimate', () => {
    const t = setup()
    expect(t.conditionals()).toEqual({ defPen: true, dmgBuff: false })
    t.act('w', 'basic')
    t.act('o', 'ultimate')
    expect(t.conditionals()!.dmgBuff).toBe(false)
    t.act('w', 'ultimate')
    expect(t.conditionals()!.dmgBuff).toBe(true)
  })

  it('is removed at the start of the wearer\'s turn, not by an extra turn or another unit\'s turn', () => {
    const t = setup()
    t.act('w', 'ultimate')
    t.battle.timeline.grantExtraTurn('w')
    t.battle.timeline.step(() => {})
    expect(t.conditionals()!.dmgBuff).toBe(true)
    t.battle.timeline.grantExtraTurn('o')
    t.battle.timeline.step(() => {})
    expect(t.conditionals()!.dmgBuff).toBe(true)
    let during: unknown
    t.battle.timeline.step((turn) => {
      expect(turn.unit).toBe('w')
      during = t.conditionals()!.dmgBuff
    })
    expect(during).toBe(false)
  })
})

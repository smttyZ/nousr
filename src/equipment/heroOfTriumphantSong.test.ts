import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { HeroOfTriumphantSong, JOINT_ATTACK } from './heroOfTriumphantSong'
import type { SetPieces } from './equipment'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const MEMO = 'w.memo'
const NAME = 'Hero of Triumphant Song'
const CD = 'set.123.cd:w'

const wearerKit: Kit = {
  characterId: '1402',
  path: 'Remembrance',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => {
    const hit = () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    const summon = () =>
      battle.addMemosprite({
        id: MEMO, owner: self.key, name: 'x', maxHp: 1000, baseAggro: 4, baseSpd: 100,
        takeTurn: () => battle.performAction(MEMO, 'memo_skill', 'skill', hit),
      })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', hit) },
        skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', summon) },
        ultimate: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, JOINT_ATTACK, 'basic', hit) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function setup(pieces: SetPieces = 4, characterId = '1402') {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = { actionDamage: (r) => (requests.push(r), fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] })) }
  const member: MemberSetup = {
    key: 'w', kit: wearerKit, eidolon: 0, affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
    equipment: { lightCone: { kind: 'lightCone', id: 'x', name: 'x', create: () => ({}) }, sets: [{ module: HeroOfTriumphantSong, pieces }] },
  }
  const battle = new Battle({
    members: [member], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
  })
  const use = (name: 'basic' | 'skill' | 'ultimate') => battle.member('w').instance.actions[name]!.use()
  const memo = () => (battle as any).memospriteMap.get(MEMO).takeTurn({})
  const given = () => battle.member('w').equipmentInstances[1]!.attackerState!('enemy1').setConditionals![NAME]
  /** Whether any price asked of the kernel so far had the switch on. */
  const priced = () => requests.map((r) => r.setConditionals![NAME])
  return { battle, use, memo, given, priced }
}

describe('Hero of Triumphant Song', () => {
  it('4 pieces: SPD +6% of base while the memosprite is on the field', () => {
    const t = setup()
    expect(t.battle.timeline.spd('w')).toBe(100)
    t.use('skill')
    expect(t.battle.timeline.spd('w')).toBeCloseTo(106)
    t.battle.removeMemosprite(MEMO)
    expect(t.battle.timeline.spd('w')).toBe(100)
  })

  it('switches on when the memosprite attacks, that attack included, for 2 turns of each holder', () => {
    const t = setup()
    t.use('skill')
    t.use('basic')
    expect(t.given()).toBe(false)
    expect(t.priced()).toEqual([false])
    t.memo()
    expect(t.priced()).toEqual([false, true])
    expect(t.given()).toBe(true)
    const { modifiers } = t.battle.timeline
    for (const unit of ['w', MEMO]) {
      expect(modifiers.get(unit, CD)!.turnsLeft).toBe(2)
      expect(modifiers.get(unit, CD)!.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: unit, countApplicationTurn: false })
    }
    t.use('basic')
    expect(t.given()).toBe(true)
    modifiers.remove('w', CD)
    t.use('basic')
    expect(t.given()).toBe(false)
  })

  it('a Joint ATK counts as the memosprite attacking, only with a memosprite on the field', () => {
    const t = setup()
    t.use('ultimate')
    expect(t.given()).toBe(false)
    t.use('skill')
    t.use('ultimate')
    expect(t.given()).toBe(true)
  })

  it('at 2 pieces does nothing of the 4-piece effect', () => {
    const t = setup(2)
    t.use('skill')
    t.memo()
    expect(t.given()).toBe(false)
    expect(t.battle.timeline.spd('w')).toBe(100)
  })

  it('refuses a wearer whose memosprite attacks it cannot tell apart, at 4 pieces only', () => {
    expect(() => setup(4, '1415')).toThrow(/NOT MODELLED/)
    expect(() => setup(2, '1415')).not.toThrow()
    expect(() => setup(4, '1409')).not.toThrow()
  })
})

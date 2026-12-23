import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { EQUIPMENT } from './index'
import { ResolutionShinesAsPearlsOfSweat } from './resolutionShinesAsPearlsOfSweat'

const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Actions: 'hit' (single on the primary), 'aoe', 'bounce' (one bounce hit). */
const Wearer: Kit = {
  characterId: 'w',
  path: 'Nihility',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => {
    const act = (parts: Parameters<Battle['attack']>[0]['parts']) => ({
      kind: 'basic' as const,
      canUse: () => true,
      use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts })),
    })
    return {
      actions: {
        basic: act([{ shape: 'single', scaling: 1, hit: 0 }]),
        aoe: act([{ shape: 'aoe', scaling: 1, hit: 0 }]),
        bounce: act([{ shape: 'bounce', scaling: 1, hits: 1, hit: 0 }]),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function setup(keys = ['a', 'b'], enemyCount = 1, kit: Kit = Wearer, wearers = keys.slice(0, 1)) {
  const requests: DamageRequest[] = []
  const members: MemberSetup[] = keys.map((key) => ({
    key,
    kit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
    kernel: { unit: { characterId: key, lightConeId: '21015', eidolon: 0, superimposition: 5 }, build: noBuild },
    ...(wearers.includes(key) && { equipment: { lightCone: ResolutionShinesAsPearlsOfSweat, sets: [] } }),
  }))
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile: loadEnemyProfile('generic-moc'),
    enemyCount,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: {
      actionDamage(request) {
        requests.push(request)
        return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 1 }] })
      },
    },
  })
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))
  const use = (key: string, action = 'basic') => battle.member(key).instance.actions[action]!.use()
  const on = (enemy: string) => battle.timeline.modifiers.on(enemy)
  /** The wearer's switch in the last request about `attacker`'s hit, as attacker or teammate. */
  const flag = (attacker: string, wearer = 'a') => {
    const r = requests.filter((x) => x.attacker.characterId === attacker).at(-1)!
    const unit = attacker === wearer ? r.attacker : r.teammates.find((t) => t.characterId === wearer)!
    return unit.lightConeConditionals?.targetEnsnared
  }
  return { battle, requests, actions, use, on, flag }
}

describe('Resolution Shines As Pearls of Sweat (21015)', () => {
  it('is registered', () => {
    expect(EQUIPMENT.lightCones.get('21015')).toBe(ResolutionShinesAsPearlsOfSweat)
  })

  it('Ensnares an enemy the wearer hits, that hit included, for 1 enemy turn', () => {
    const t = setup()
    t.use('a')
    expect(t.flag('a')).toBe(true)
    expect(t.on(t.battle.primary)).toEqual([expect.objectContaining({ debuff: true, source: 'a', chance: 1, turnsLeft: 1 })])
    expect(t.on(t.battle.primary)[0]!.duration).toMatchObject({ turns: 1, tick: 'turnEnd', clock: t.battle.primary })
  })

  it('the switch is then on for the wearer and for a teammate; before that both are told false', () => {
    const t = setup()
    t.use('b')
    expect(t.flag('b')).toBe(false)
    t.use('a')
    t.use('b')
    t.use('a')
    expect([t.flag('a'), t.flag('b')]).toEqual([true, true])
  })

  it('outside the wearer\'s own actions the switch follows the debuff', () => {
    const t = setup()
    const state = () => t.battle.member('a').equipmentInstances[0]!.attackerState!(t.battle.primary).lightConeConditionals!.targetEnsnared
    expect(state()).toBe(false)
    t.use('b')
    expect(state()).toBe(false)
    t.use('a')
    expect(state()).toBe(true)
    t.battle.timeline.modifiers.remove(t.battle.primary, t.on(t.battle.primary)[0]!.id)
    expect(state()).toBe(false)
  })

  it('does not refresh or re-inflict while it is up', () => {
    const t = setup()
    t.use('a')
    const first = t.on(t.battle.primary)[0]!
    t.use('a')
    expect(t.on(t.battle.primary)[0]).toBe(first)
    expect(t.actions.map((a) => a.debuffed.length)).toEqual([1, 0])
  })

  it('a teammate\'s hit does not Ensnare', () => {
    const t = setup()
    t.use('b')
    expect(t.on(t.battle.primary)).toEqual([])
  })

  it('AoE Ensnares every enemy', () => {
    const t = setup(['a'], 3)
    t.use('a', 'aoe')
    for (const enemy of t.battle.enemies.ids) expect(t.on(enemy)).toHaveLength(1)
  })

  it('uncertain hits: presence is the union, and the action reports only the new chance', () => {
    const t = setup(['a'], 2)
    t.use('a', 'bounce')
    const enemy = t.battle.primary
    expect(t.on(enemy)[0]!.chance).toBeCloseTo(0.5, 12)
    t.use('a', 'bounce')
    expect(t.on(enemy)[0]!.chance).toBeCloseTo(0.75, 12)
    expect(t.actions[1]!.debuffChance[enemy]).toBeCloseTo(0.25, 12)
    t.use('a', 'basic')
    expect(t.actions[2]!.debuffChance[enemy]).toBeCloseTo(0.25, 12)
    expect(t.on(enemy)[0]!.chance).toBe(1)
  })

  it('two wearers: one Ensnared, supplied by whoever applied it', () => {
    const t = setup(['a', 'b'], 1, Wearer, ['a', 'b'])
    t.use('a')
    t.use('b')
    expect(t.on(t.battle.primary)).toHaveLength(1)
    expect([t.flag('b', 'b'), t.flag('b', 'a')]).toEqual([false, true])
  })

  it('does nothing for a wearer who is not Nihility', () => {
    const t = setup(['a'], 1, { ...Wearer, path: 'Destruction' })
    t.use('a')
    expect(t.on(t.battle.primary)).toEqual([])
    expect(t.flag('a')).toBe(false)
  })
})

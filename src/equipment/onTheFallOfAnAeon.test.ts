import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { TrailblazerDestruction } from '../kits/trailblazerDestruction'
import { AnInstantBeforeAGaze } from './anInstantBeforeAGaze'
import type { EquipmentInstance } from './equipment'
import { OnTheFallOfAnAeon } from './onTheFallOfAnAeon'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** The light cone's conditionals at each hit the wearer deals. */
function setup(toughness = 100_000) {
  let module: EquipmentInstance | undefined
  const kernel: DamageKernel = {
    actionDamage: () => {
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, BREAK: [{ damage: 100 }] }, ZERO_STATS)
    },
  }
  const wearer: MemberSetup = {
    key: 'tb',
    kit: TrailblazerDestruction,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '8001', lightConeId: '24000', eidolon: 0, superimposition: 1 }, build: noBuild },
    equipment: { lightCone: { ...OnTheFallOfAnAeon, create: (b, w) => (module = OnTheFallOfAnAeon.create(b, w)) }, sets: [] },
  }
  const battle = new Battle({
    members: [wearer], policy: [], profile: { ...profile, toughness }, enemyCount: 1, weaknesses: 'all', cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false }, kernel,
  })
  const instance = battle.member('tb').instance
  const state = () => module!.attackerState!('enemy1').lightConeConditionals!
  /** The light cone's conditionals as the hit of a Basic is dealt. */
  let seen: ReturnType<typeof state> | undefined
  battle.timeline.bus.on('damageDealt', (d) => {
    if (d.ability === 'BASIC') seen = state()
  })
  const use = () => {
    instance.actions.basic!.use()
    return seen
  }
  let serial = 100
  const turnEnd = () => battle.timeline.modifiers.tick({ unit: 'tb', serial: ++serial, index: serial, at: 0, cycle: 1 } as TurnInfo, 'turnEnd')
  return { battle, use, turnEnd, state }
}

describe('On the Fall of an Aeon', () => {
  it('the attack that gives a stack has it; 4 at most', () => {
    const t = setup()
    const seen: unknown[] = []
    for (let i = 0; i < 6; i++) seen.push(t.use()?.atkBoostStacks)
    expect(seen).toEqual([1, 2, 3, 4, 4, 4])
  })

  it('an action that does not attack gives no stack', () => {
    const t = setup()
    t.battle.performAction('tb', 'skill', 'skill', () => {})
    expect(t.use()?.atkBoostStacks).toBe(1)
  })

  it("a teammate's or a trigger's action gives none", () => {
    const t = setup()
    t.battle.performAction('tb', 'zone', 'trigger', () => {
      t.battle.attack({ attacker: 'tb', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    })
    expect(t.use()?.atkBoostStacks).toBe(1)
  })

  it('a break: DMG for 2 turns, counted at turn end; no DMG before it', () => {
    const t = setup(60)
    expect(t.use()?.weaknessBreakDmgBuff).toBe(false)
    // The second Basic breaks (30 + 30).
    t.use()
    const state = () => t.state().weaknessBreakDmgBuff
    expect(state()).toBe(true)
    t.turnEnd()
    expect(state()).toBe(true)
    t.turnEnd()
    expect(state()).toBe(false)
  })

  it("another attacker's break gives nothing", () => {
    const t = setup()
    t.battle.timeline.bus.emit('weaknessBroken', { enemy: 'enemy1', attacker: 'x', element: 'Fire', at: 0, cycle: 1 })
    expect(t.use()?.weaknessBreakDmgBuff).toBe(false)
  })
})

describe('An Instant Before a Gaze', () => {
  it('has no behaviour: Fribbels derives it', () => {
    const t = setup()
    expect(AnInstantBeforeAGaze.id).toBe('23018')
    expect(AnInstantBeforeAGaze.create(t.battle, t.battle.member('tb'))).toEqual({})
  })
})

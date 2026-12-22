import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { ScentAloneStaysTrue, WOEFREE } from './scentAloneStaysTrue'
import { noBuild, noCone, policyOf, profile, scriptedKit } from './setTestKit'

const WOE = `${WOEFREE}:w`

function setup(superimposition = 1, be = 0.6) {
  const state = { be }
  const kernel: DamageKernel = {
    actionDamage: () => {
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, BREAK: hit }, { ...ZERO_STATS, BE: state.be })
    },
  }
  const member = (key: string, cone: boolean): MemberSetup => ({
    key,
    kit: scriptedKit(key),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 10_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: key, lightConeId: '23032', eidolon: 0, superimposition }, build: noBuild },
    equipment: { lightCone: cone ? ScentAloneStaysTrue : noCone, sets: [] },
  })
  const battle = new Battle({
    members: [member('w', true), member('a', false)],
    policy: [...policyOf('w', []), ...policyOf('a', [])],
    profile,
    enemyCount: 2,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const [wearer] = battle.members
  const equipment = wearer!.equipmentInstances[0]!
  const use = (who: string, action: 'basic' | 'ultimate') => battle.member(who).instance.actions[action]!.use()
  const injected = (enemy = 'enemy1') => equipment.attackerState!(enemy).injectedBuffs!.map((b) => [b.stat, b.value, b.target])
  const team = (enemy = 'enemy1') => equipment.teammateState!(battle.member('a'), enemy).lightConeConditionals
  return { battle, equipment, use, injected, team, state }
}

describe('Scent Alone Stays True', () => {
  it('only the wearer\'s Ultimate puts Woefree on the enemies it attacks, as one debuff each', () => {
    const t = setup()
    t.use('w', 'basic')
    t.use('a', 'ultimate')
    expect(t.battle.timeline.modifiers.has('enemy1', WOE)).toBe(false)
    t.use('w', 'ultimate')
    for (const enemy of ['enemy1', 'enemy2']) expect(t.battle.timeline.modifiers.get(enemy, WOE)!.debuff).toBe(true)
    expect(t.battle.debuffCount('enemy1')).toBe(1)
  })

  it('10% to 18% by superimposition, plus 8% to 16% when the wearer had 150% Break Effect', () => {
    for (const [s, plain, boosted] of [[1, 0.1, 0.18], [3, 0.14, 0.26], [5, 0.18, 0.34]] as const) {
      for (const [be, value, extra] of [[1.49, plain, false], [1.5, boosted, true]] as const) {
        const t = setup(s, be)
        expect(t.injected()).toEqual([])
        expect(t.team()).toEqual({ woefreeState: false, additionalVulnerability: false })
        t.use('w', 'ultimate')
        expect(t.injected()).toEqual([['VULNERABILITY', expect.closeTo(value, 9), 'self']])
        expect(t.team()).toEqual({ woefreeState: true, additionalVulnerability: extra })
        // The wearer's own switch is off: the value is injected.
        expect(t.equipment.attackerState!('enemy1').lightConeConditionals).toEqual({ woefreeState: false })
      }
    }
  })

  it('keeps the Break Effect read when it was put on', () => {
    const t = setup(1, 1.6)
    t.use('w', 'ultimate')
    t.state.be = 0.5
    t.battle.member('w')
    expect(t.team()!.additionalVulnerability).toBe(true)
  })

  it('lasts 2 of the enemy\'s turns, counted at their end', () => {
    const t = setup()
    t.use('w', 'ultimate')
    const has = () => t.battle.timeline.modifiers.has('enemy1', WOE)
    const enemyTurn = (during?: () => void) => {
      for (;;) {
        let unit = ''
        t.battle.timeline.step((turn) => {
          unit = turn.unit
          if (unit === 'enemy1') during?.()
        })
        if (unit === 'enemy1') return
      }
    }
    enemyTurn()
    expect(has()).toBe(true)
    enemyTurn(() => expect(has()).toBe(true))
    expect(has()).toBe(false)
  })
})

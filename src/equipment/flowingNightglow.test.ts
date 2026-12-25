import { describe, expect, it } from 'vitest'
import type { MemberSetup } from '../battle/battle'
import { CADENZA_MODIFIER, FlowingNightglow } from './flowingNightglow'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

function setup(options: { superimposition?: number, path?: 'Harmony' | 'Hunt', energyRegen?: number } = {}) {
  const wearerKit = { ...scriptedKit('w', [], 100), path: options.path ?? ('Harmony' as const) }
  const wearer: MemberSetup = {
    ...memberOf('w', wearerKit, undefined, { energyRegen: options.energyRegen ?? 0 }),
    equipment: { lightCone: FlowingNightglow, sets: [] },
  }
  wearer.kernel = { ...wearer.kernel, unit: { ...wearer.kernel.unit, superimposition: options.superimposition ?? 1 } }
  const ally = memberOf('a', scriptedKit('a', [], 100))
  const { kernel } = recordingKernel()
  const battle = battleOf([wearer, ally], [idle('w'), idle('a')], kernel)
  const gear = instanceOf(battle, 'w', 0)
  const me = () => battle.party.get('w')
  const attack = (who: string) => battle.member(who).instance.actions.basic!.use()
  const stacks = () => gear.attackerState!('enemy1').lightConeConditionals!.cantillationStacks
  return { battle, gear, me, attack, stacks }
}

const act = (t: ReturnType<typeof setup>, actor: string, kind: 'skill' | 'ultimate' | 'trigger', hits: boolean, name: string = kind) =>
  t.battle.performAction(actor, name, kind, () => {
    if (hits) t.battle.attack({ attacker: actor, ability: 'ULT', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
  })

describe('Cantillation', () => {
  it('is a stack per ally attack up to 5, each worth 3% Energy Regeneration Rate (5% at S5)', () => {
    for (const [superimposition, per] of [[1, 0.03], [5, 0.05]] as const) {
      const t = setup({ superimposition, energyRegen: 0.1 })
      t.attack('a')
      t.attack('w')
      expect(t.stacks()).toBe(2)
      expect(t.me().energyRegen).toBeCloseTo(0.1 + 2 * per, 12)
      for (let i = 0; i < 6; i++) t.attack('a')
      expect(t.stacks()).toBe(5)
      expect(t.me().energyRegen).toBeCloseTo(0.1 + 5 * per, 12)
    }
  })

  it('counts nothing for an action with no attack or a trigger', () => {
    const t = setup()
    act(t, 'a', 'skill', false)
    act(t, 'a', 'trigger', true)
    expect(t.stacks()).toBe(0)
  })

  it("has the wearer's own Basic ATK stack up before the action ends", () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.stacks()))
    t.attack('w')
    expect(seen).toEqual([1])
    expect(t.stacks()).toBe(1)
  })

  it('goes at the wearer\'s Ultimate, which gives Cadenza; an attacking Ultimate gives a new stack', () => {
    const t = setup()
    t.attack('a')
    t.attack('a')
    act(t, 'w', 'ultimate', false)
    expect(t.stacks()).toBe(0)
    expect(t.me().energyRegen).toBeCloseTo(0, 12)
    act(t, 'w', 'ultimate', true)
    expect(t.stacks()).toBe(1)
  })
})

describe('Cadenza', () => {
  it('switches Fribbels on, and gives the wearer the DMG Fribbels leaves out', () => {
    for (const [superimposition, dmg] of [[1, 0.24], [5, 0.4]] as const) {
      const t = setup({ superimposition })
      expect(t.gear.attackerState!('enemy1').lightConeConditionals!.cadenzaActive).toBe(false)
      expect(t.gear.attackerState!('enemy1').injectedBuffs).toBeUndefined()
      expect(t.gear.teammateState!(t.battle.member('a'), 'enemy1').lightConeConditionals!.cadenzaActive).toBe(false)
      act(t, 'w', 'ultimate', false)
      expect(t.gear.attackerState!('enemy1').lightConeConditionals!.cadenzaActive).toBe(true)
      expect(t.gear.attackerState!('enemy1').injectedBuffs).toMatchObject([{ stat: 'DMG_PERCENT', value: dmg }])
      expect(t.gear.teammateState!(t.battle.member('a'), 'enemy1').lightConeConditionals!.cadenzaActive).toBe(true)
    }
  })

  it('lasts until the end of the wearer\'s turn after the one it was used in', () => {
    const t = setup()
    act(t, 'w', 'ultimate', false)
    const up = () => t.battle.timeline.modifiers.has('w', `${CADENZA_MODIFIER}:w`)
    const seen: boolean[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === 'w') seen.push(up())
    })
    t.battle.run()
    expect(seen.slice(0, 2)).toEqual([true, false])
  })

  it('is off for a downed wearer', () => {
    const t = setup()
    act(t, 'w', 'ultimate', false)
    t.battle.party.takeDamage('w', 1e12, 'enemy1')
    expect(t.gear.teammateState!(t.battle.member('a'), 'enemy1').lightConeConditionals!.cadenzaActive).toBe(false)
  })
})

it('does nothing for a wearer off the Path of Harmony, and refuses a bad superimposition', () => {
  const t = setup({ path: 'Hunt' })
  t.attack('a')
  expect(t.gear.attackerState).toBeUndefined()
  expect(t.me().energyRegen).toBe(0)
  expect(() => setup({ superimposition: 6 })).toThrow(/superimposition/)
})

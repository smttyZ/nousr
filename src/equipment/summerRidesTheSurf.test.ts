import { describe, expect, it } from 'vitest'
import { battleOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import { SummerRidesTheSurf, UPDRAFT_MODIFIER } from './summerRidesTheSurf'

function setup(superimposition = 1) {
  const member = memberOf('a', scriptedKit('a'), undefined, { baseSpd: 100 })
  member.equipment = { lightCone: SummerRidesTheSurf, sets: [] }
  member.kernel.unit.superimposition = superimposition
  const battle = battleOf([member], [{ unit: 'a', use: 'basic', when: [] }], recordingKernel().kernel)
  const state = () => battle.member('a').equipmentInstances[0]!.attackerState!('enemy1').lightConeConditionals!
  const skill = (name: string, actor = 'a') => battle.performAction(actor, name, 'elationSkill', () => {})
  return { battle, state, skill }
}

describe('Summer Rides the Surf', () => {
  it('Updraft: SPD from the first Elation Skill, before its damage, by superimposition', () => {
    for (const [s, spd] of [[1, 124], [5, 140]] as const) {
      const t = setup(s)
      expect(t.state()).toEqual({ updraftSpdBuff: false, uptrendElationBuff: false })
      expect(t.battle.timeline.spd('a')).toBeCloseTo(100, 9)
      let during: unknown
      t.battle.performAction('a', 'one', 'elationSkill', () => (during = t.state().updraftSpdBuff))
      expect(during).toBe(true)
      expect(t.battle.timeline.spd('a')).toBeCloseTo(spd, 9)
    }
  })

  it('has no duration', () => {
    const t = setup()
    t.skill('one')
    for (let i = 1; i <= 10; i++) t.battle.timeline.modifiers.tick({ unit: 'a', serial: i, index: i, at: 0, cycle: 1 }, 'turnEnd')
    expect(t.battle.timeline.modifiers.has('a', UPDRAFT_MODIFIER)).toBe(true)
  })

  it('Uptrend: only once an Elation Skill differs from the last one, and it stays', () => {
    const t = setup()
    t.skill('one')
    t.skill('one')
    expect(t.state().uptrendElationBuff).toBe(false)
    t.skill('two')
    expect(t.state().uptrendElationBuff).toBe(true)
    t.skill('two')
    expect(t.state().uptrendElationBuff).toBe(true)
  })

  it('ignores other actions and other characters', () => {
    const t = setup()
    t.battle.performAction('a', 'basic', 'basic', () => {})
    t.skill('one', 'b')
    expect(t.state().updraftSpdBuff).toBe(false)
  })

  it('1 Skill Point at the start of the battle and after every 3rd Elation Skill', () => {
    const t = setup()
    t.battle.spendSkillPoints(3, 'a')
    expect(t.battle.skillPoints).toBe(0)
    t.battle.timeline.bus.emit('battleStart', { at: 0 })
    expect(t.battle.skillPoints).toBe(1)
    t.skill('one')
    t.skill('one')
    expect(t.battle.skillPoints).toBe(1)
    t.skill('one')
    expect(t.battle.skillPoints).toBe(2)
    t.skill('one')
    t.skill('one')
    expect(t.battle.skillPoints).toBe(2)
    t.skill('one')
    expect(t.battle.skillPoints).toBe(3)
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => setup(6)).toThrow('superimposition')
  })
})

import { describe, expect, it } from 'vitest'
import type { Kit } from '../kits/kit'
import { DivinerOfDistantReach, DIVINER } from './divinerOfDistantReach'
import { EverGloriousMagicalGirl, MAGICAL_GIRL } from './everGloriousMagicalGirl'
import { GREAT_FORTUNE, WhenSheDecidedToSee } from './whenSheDecidedToSee'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const elation = (key: string): Kit => ({ ...scriptedKit(key), path: 'Elation' })

describe('Ever-Glorious Magical Girl', () => {
  const build = (pieces: 2 | 4) => {
    const battle = battleOf(
      [memberOf('w', elation('w'), { module: EverGloriousMagicalGirl, pieces })],
      [idle('w')],
      recordingKernel().kernel,
    )
    const stacks = () => instanceOf(battle, 'w').attackerState?.(battle.primary).setConditionals?.[MAGICAL_GIRL]
    return { battle, stacks }
  }

  it('is set 129 by its Fribbels name', () => {
    expect([EverGloriousMagicalGirl.setId, EverGloriousMagicalGirl.name]).toEqual(['129', 'Ever-Glorious Magical Girl'])
  })

  it('counts 1 stack per 5 Punchline gained in total, the start of battle included, at most 10', () => {
    const { battle, stacks } = build(4)
    battle.elation.start() // 1 Punchline
    battle.elation.gainPunchline(3)
    expect(stacks()).toBe(0)
    battle.elation.gainPunchline(1)
    expect(stacks()).toBe(1)
    battle.elation.gainPunchline(500)
    expect(stacks()).toBe(10)
  })

  it('takes nothing back when Punchline is lost', () => {
    const { battle, stacks } = build(4)
    battle.elation.start()
    battle.elation.gainPunchline(4)
    battle.elation.losePunchline(5)
    expect(stacks()).toBe(1)
    battle.elation.gainPunchline(5)
    expect(stacks()).toBe(2)
  })

  it('does nothing with 2 pieces', () => {
    expect(build(2).stacks()).toBeUndefined()
  })
})

describe('Diviner of Distant Reach', () => {
  const build = (pieces: 2 | 4) => {
    const battle = battleOf(
      [memberOf('w', elation('w'), { module: DivinerOfDistantReach, pieces }), memberOf('a', elation('a'))],
      [idle('w'), idle('a')],
      recordingKernel().kernel,
    )
    const instance = () => instanceOf(battle, 'w')
    const mine = () => instance().attackerState?.(battle.primary).setConditionals?.[DIVINER]
    const team = () => instance().teammateState?.(battle.member('a'), battle.primary).teamRelicSet
    const act = (actor: string, kind: 'basic' | 'elationSkill') => battle.performAction(actor, kind, kind, () => {})
    return { mine, team, act }
  }

  it('is set 130 by its Fribbels name', () => {
    expect([DivinerOfDistantReach.setId, DivinerOfDistantReach.name]).toEqual(['130', 'Diviner of Distant Reach'])
  })

  it("is off until the wearer's first Elation Skill, not its other actions or another's Elation Skill", () => {
    const t = build(4)
    t.act('w', 'basic')
    t.act('a', 'elationSkill')
    expect([t.mine(), t.team()]).toEqual([false, undefined])
    t.act('w', 'elationSkill')
    expect([t.mine(), t.team()]).toEqual([true, DIVINER])
  })

  it('does nothing with 2 pieces', () => {
    const t = build(2)
    t.act('w', 'elationSkill')
    expect([t.mine(), t.team()]).toEqual([undefined, undefined])
  })
})

describe('When She Decided to See', () => {
  const build = (superimposition = 1) => {
    const wearer = memberOf('w', scriptedKit('w', [], 200))
    wearer.equipment = { lightCone: WhenSheDecidedToSee, sets: [] }
    wearer.kernel = { ...wearer.kernel, unit: { ...wearer.kernel.unit, superimposition } }
    const other = scriptedKit('a')
    const battle = battleOf([wearer, memberOf('a', other)], [idle('w'), idle('a')], recordingKernel().kernel, {
      start: { energy: 0, skillPoints: 3, techniques: false },
    })
    const fortune = () => instanceOf(battle, 'w', 0).attackerState!(battle.primary).lightConeConditionals!.greatFortune
    const team = () => instanceOf(battle, 'w', 0).teammateState!(battle.member('a'), battle.primary).lightConeConditionals!.greatFortune
    let serial = 10
    const turn = () => {
      const info = { unit: 'w', serial: ++serial, index: serial, at: 0, cycle: 1 }
      battle.timeline.modifiers.tick(info, 'turnEnd')
    }
    const energy = () => battle.party.get('w').energy
    const ultimate = (effect: () => void) => battle.performAction('w', 'ultimate', 'ultimate', effect)
    const buffAlly = () => battle.timeline.modifiers.apply({ id: 'buff', target: 'a', source: 'w' })
    return { battle, fortune, team, turn, energy, ultimate, buffAlly }
  }

  it('starts with Great Fortune and 15 fixed energy', () => {
    const t = build()
    expect([t.fortune(), t.team(), t.energy()]).toEqual([true, true, 15])
  })

  it('raises the energy gains by its ERR while held, and only then', () => {
    const t = build(5)
    expect(t.battle.party.gainEnergy('w', 10)).toBeCloseTo(12, 9)
    for (let i = 0; i < 3; i++) t.turn()
    expect(t.battle.party.gainEnergy('w', 10)).toBeCloseTo(10, 9)
  })

  it('lasts 3 turns, refreshed (without stacking its ERR) by an Ultimate on an ally', () => {
    const t = build()
    t.turn()
    t.turn()
    expect(t.fortune()).toBe(true)
    t.ultimate(t.buffAlly)
    expect(t.battle.party.gainEnergy('w', 100)).toBeCloseTo(112, 9)
    t.turn()
    t.turn()
    expect(t.fortune()).toBe(true)
    t.turn()
    expect([t.fortune(), t.team(), t.battle.timeline.modifiers.has('w', GREAT_FORTUNE)]).toEqual([false, false, false])
    t.ultimate(t.buffAlly)
    expect(t.fortune()).toBe(true)
  })

  it('is not gained by an Ultimate that touches no ally', () => {
    const t = build()
    for (let i = 0; i < 3; i++) t.turn()
    t.ultimate(() => {})
    expect(t.fortune()).toBe(false)
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => build(6)).toThrow(/superimposition/)
  })
})

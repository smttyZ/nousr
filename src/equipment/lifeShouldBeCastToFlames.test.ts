import { describe, expect, it } from 'vitest'
import { wearing } from './conesBTestKit'
import { LifeShouldBeCastToFlames, SMELT } from './lifeShouldBeCastToFlames'

function setup(enemyCount = 1) {
  const t = wearing(LifeShouldBeCastToFlames, { path: 'Erudition', maxEnergy: 140, enemyCount, mates: ['a'] })
  const smelt = () => t.battle.timeline.modifiers.get('enemy1', SMELT)
  const teammate = (enemy = 'enemy1') => t.teammateState('a', enemy).lightConeConditionals
  const enemyTurnEnd = (enemy = 'enemy1') => t.endTurn(enemy)
  return { ...t, smelt, teammate, enemyTurnEnd }
}

describe('Life Should Be Cast to Flames (23041)', () => {
  it('10 Energy at the start of the wearer\'s turns only', () => {
    const t = setup()
    const start = t.battle.party.get('w').energy
    t.startTurn('a')
    t.endTurn()
    expect(t.battle.party.get('w').energy).toBe(start)
    t.startTurn()
    expect(t.battle.party.get('w').energy - start).toBeCloseTo(10)
  })

  it('DEF down on the enemy it hits, for that attack and for teammates, 2 enemy turns counted at turn end', () => {
    const t = setup()
    expect(t.switches()).toEqual({ dmgBoost: false, defPen: false })
    let during: unknown
    t.battle.timeline.bus.on('damageDealt', () => (during ??= t.switches().defPen))
    t.act('basic')
    expect(during).toBe(true)
    // The first pricing, before any debuff is booked, already has it.
    expect(t.requests[0]!.attacker.lightConeConditionals).toMatchObject({ defPen: true })
    expect(t.smelt()?.debuff).toBe(true)
    expect(t.switches().defPen).toBe(true)
    expect(t.teammate()).toEqual({ defPen: true })
    expect(t.teammate('enemy9')).toEqual({ defPen: false })
    t.enemyTurnEnd()
    t.startTurn('enemy1')
    expect(t.teammate()).toEqual({ defPen: true })
    t.enemyTurnEnd()
    expect(t.teammate()).toEqual({ defPen: false })
  })

  it('a new hit restarts the duration; a teammate\'s hit applies nothing', () => {
    const t = setup()
    t.act('basic', 'a')
    expect(t.smelt()).toBeUndefined()
    t.act('basic')
    t.enemyTurnEnd()
    t.act('basic')
    t.enemyTurnEnd()
    expect(t.smelt()).toBeDefined()
  })

  it('DMG only against an enemy with a Weakness the wearer implanted', () => {
    const t = setup(2)
    const implant = (source: string, enemy: string) =>
      t.battle.applyDebuff({ id: 'anaxa.weakness_implant', target: enemy, source })
    implant('a', 'enemy1')
    expect(t.switches().dmgBoost).toBe(false)
    implant('w', 'enemy2')
    expect(t.state('enemy2').lightConeConditionals!.dmgBoost).toBe(true)
    expect(t.state('enemy1').lightConeConditionals!.dmgBoost).toBe(false)
  })

  it('two wearers: while the other one\'s reduction is on, only that one\'s switch is, so DEF is not reduced twice', () => {
    const t = setup()
    t.battle.applyDebuff({ id: SMELT, target: 'enemy1', source: 'a', duration: { turns: 2, tick: 'turnEnd' } })
    t.act('basic')
    expect(t.requests[0]!.attacker.lightConeConditionals).toMatchObject({ defPen: false })
    // The wearer's own hit took it over.
    expect(t.smelt()?.source).toBe('w')
    expect(t.switches().defPen).toBe(true)
  })
})

import { describe, expect, it } from 'vitest'
import { Arlan, arlanModifierIds, arlanScalings } from './arlan'
import { Ally, field, levelsWith, type FieldOptions } from './yanqingBatchTestKit'
import type { LevelView } from '../levels/levels'

const ids = arlanModifierIds('ar')

function setup(eidolon = 0, options: FieldOptions = {}, levels?: LevelView) {
  return field([{ key: 'ar', kit: Arlan, eidolon, ...(levels && { levels }) }, { key: 'a', kit: Ally }], options)
}
type T = ReturnType<typeof setup>
const hp = (t: T) => t.battle.party.get('ar').hp
/** Leaves him at `share` of his 1000 Max HP. */
const at = (t: T, share: number) => t.battle.party.consumeHp('ar', 1000 * (1 - share))
/** The DMG% the Talent injects on top of Fribbels', or 0. */
const injected = (t: T) => t.state().injectedBuffs?.[0]?.value ?? 0
const ult = (t: T) => {
  t.battle.party.setEnergy('ar', 110)
  t.use('ultimate')
}

describe('actions', () => {
  it('Basic: 100%, +20, +1 SP, 30 toughness', () => {
    const t = setup()
    expect(t.damageOf(() => t.use('basic'))).toBeCloseTo(1000, 6)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.enemies.toughness('enemy1')).toBe(450)
  })

  it('Skill: 15% of Max HP, 240%, +30, 60 toughness, no Skill Point either way', () => {
    const t = setup()
    expect(t.damageOf(() => t.use('skill'))).toBeCloseTo(2400, 6)
    expect(hp(t)).toBeCloseTo(850, 9)
    expect(t.energy()).toBe(30)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.battle.enemies.toughness('enemy1')).toBe(420)
    const none = setup(0, { start: { energy: 0, skillPoints: 0, techniques: false } })
    expect(none.battle.member('ar').instance.actions.skill!.canUse()).toBe(true)
  })

  it('the HP is spent down to 1 at the least, and before the hit', () => {
    const t = setup()
    const shares: number[] = []
    t.battle.timeline.bus.on('damageDealt', () => shares.push(hp(t)))
    at(t, 0.1)
    t.use('skill')
    expect(hp(t)).toBe(1)
    expect(shares).toEqual([1])
  })

  it('Ultimate: 320% on the target, 160% adjacent, 60 toughness each, +5', () => {
    const t = setup(0, { enemyCount: 3 })
    const primary = t.battle.primary
    expect(t.damageOf(() => ult(t))).toBeCloseTo(3200 + 2 * 1600, 6)
    expect(t.energy()).toBe(5)
    expect(t.battle.enemies.toughness(primary)).toBe(420)
    for (const enemy of t.battle.adjacentEnemies(primary)) expect(t.battle.enemies.toughness(enemy)).toBe(420)
  })

  it('the Ultimate needs 110 energy', () => {
    const t = setup()
    expect(t.battle.member('ar').instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('ar', 110)
    expect(t.battle.member('ar').instance.actions.ultimate!.canUse()).toBe(true)
  })
})

describe('Pain and Anger', () => {
  it('is max x missing HP: the difference from Fribbels min(max, missing) is injected', () => {
    const t = setup()
    expect(injected(t)).toBe(0)
    at(t, 0.5)
    expect(t.state().characterConditionals).toEqual({ selfCurrentHpPercent: 0.5 })
    expect(injected(t)).toBeCloseTo(0.36 - 0.5, 9)
  })

  it('at 1 HP the slider holds at 1% and the bonus is still right', () => {
    const t = setup()
    t.battle.party.consumeHp('ar', 5000)
    expect(t.state().characterConditionals).toEqual({ selfCurrentHpPercent: 0.01 })
    expect(injected(t)).toBeCloseTo(0.72 * 0.999 - 0.72, 9)
  })

  it('E5 and a lower talent level change the maximum', () => {
    const five = setup(5)
    at(five, 0.5)
    expect(injected(five)).toBeCloseTo(0.396 - 0.5, 9)
    const six = setup(0, {}, levelsWith('1008', 0, { ability: 'talent', level: 6 }))
    at(six, 0.5)
    expect(injected(six)).toBeCloseTo(0.27 - 0.5, 9)
  })
})

describe('eidolons', () => {
  it('E3 and E5 multiples', () => {
    expect(arlanScalings(2)).toMatchObject({ basic: 1, skill: 2.4, ult: 3.2, ultAdjacent: 1.6, talent: 0.72 })
    expect(arlanScalings(3)).toMatchObject({ basic: 1.1, skill: 2.64 })
    expect(arlanScalings(5)).toMatchObject({ ult: 3.456, ultAdjacent: 1.728, talent: 0.792 })
  })

  it('E6 at 50% HP or less: the adjacent enemies take the main multiple', () => {
    for (const [eidolon, share, adjacent] of [[6, 0.5, 3456], [6, 0.51, 1728], [5, 0.5, 1728]] as const) {
      const t = setup(eidolon, { enemyCount: 3 })
      at(t, share)
      expect(t.damageOf(() => ult(t))).toBeCloseTo(3456 + 2 * adjacent, 6)
    }
  })

  it('E4: once, a killing blow leaves him at 25% of Max HP', () => {
    const t = setup(4)
    t.battle.party.takeDamage('ar', 5000, 'enemy1')
    expect(hp(t)).toBeCloseTo(250, 9)
    expect(t.q('revive_ready')).toBe(false)
    t.battle.party.takeDamage('ar', 5000, 'enemy1')
    expect(t.battle.party.get('ar').downed).toBe(true)
  })

  it('E4 ends after his second turn', () => {
    const t = setup(4)
    t.turn()
    expect(t.q('revive_ready')).toBe(true)
    t.turn()
    expect(t.battle.timeline.modifiers.has('ar', ids.revive)).toBe(false)
    t.battle.party.takeDamage('ar', 5000, 'enemy1')
    expect(t.battle.party.get('ar').downed).toBe(true)
  })

  it('no E4 below E4', () => {
    const t = setup(3)
    t.battle.party.takeDamage('ar', 5000, 'enemy1')
    expect(t.battle.party.get('ar').downed).toBe(true)
  })

  it('a lower Skill and Ultimate level lower the multiples', () => {
    const skill = setup(0, {}, levelsWith('1008', 0, { ability: 'skill', level: 6 }))
    expect(skill.damageOf(() => skill.use('skill'))).toBeCloseTo(1800, 6)
    const u = setup(0, { enemyCount: 3 }, levelsWith('1008', 0, { ability: 'ult', level: 6 }))
    expect(u.damageOf(() => ult(u))).toBeCloseTo(2560 + 2 * 1280, 6)
  })
})

describe('Technique', () => {
  it('takes 60 toughness off the primary enemy and deals no damage', () => {
    const t = setup(0, { techniques: true, enemyCount: 3 })
    expect(t.total()).toBe(0)
    expect(t.battle.enemies.toughness(t.battle.primary)).toBe(420)
    const off = setup()
    expect(off.battle.enemies.toughness('enemy1')).toBe(480)
  })
})

describe('countdown phases', () => {
  it('E4 (2 turns) drops at a turn end', () => {
    const t = setup(4)
    expect(t.countdown(() => t.battle.timeline.modifiers.has('ar', ids.revive), 2)).toEqual([true, false])
  })
})

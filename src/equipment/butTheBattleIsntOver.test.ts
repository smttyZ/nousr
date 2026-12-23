import { describe, expect, it } from 'vitest'
import { makeBattle, stubKit } from '../kits/supportTestKit'
import { ButTheBattleIsntOver } from './butTheBattleIsntOver'

/** A Harmony wearer (first to act) with the light cone and two allies. The stubs' `heal` is an Ultimate on allies, `ultimate` on enemies. */
function setup(options: { path?: 'Harmony' | 'Hunt', superimposition?: number } = {}) {
  const t = makeBattle([
    { key: 'wearer', kit: stubKit({ path: options.path ?? 'Harmony' }), speed: 120, lightCone: ButTheBattleIsntOver, superimposition: options.superimposition ?? 1 },
    { key: 'dps', kit: stubKit(), speed: 100 },
    { key: 'sup', kit: stubKit(), speed: 80 },
  ])
  const buffed = (key: string) =>
    t.battle.member('wearer').equipmentInstances[0]!.teammateState!(t.battle.member(key), t.battle.primary).lightConeConditionals!.postSkillDmgBuff
  return { ...t, buffed }
}

describe("But the Battle Isn't Over", () => {
  it('rejects a bad superimposition', () => {
    expect(() => setup({ superimposition: 6 })).toThrow(/superimposition must be 1 to 5/)
  })
  it('the next ally to take a turn after the Skill gets the DMG buff, for that turn', () => {
    const t = setup()
    expect(t.buffed('dps')).toBe(false)
    t.turn('wearer', () => t.use('wearer', 'nothing'))
    expect(t.buffed('dps')).toBe(false)
    t.turn('dps', () => {
      expect(t.buffed('dps')).toBe(true)
      expect(t.buffed('sup')).toBe(false)
      expect(t.buffed('wearer')).toBe(false)
    })
    expect(t.buffed('dps')).toBe(false)
  })
  it('1 Skill Point for an Ultimate on an ally, on the 1st and 3rd use', () => {
    const t = setup()
    const got: number[] = []
    for (let i = 0; i < 4; i++) {
      t.use('wearer', 'heal')
      got.push(t.battle.skillPoints)
    }
    expect(got).toEqual([4, 4, 5, 5])
  })
  it('an Ultimate on enemies pays nothing, but ends the cooldown', () => {
    const t = setup()
    t.use('wearer', 'ultimate')
    expect(t.battle.skillPoints).toBe(3)
    t.use('wearer', 'heal')
    t.use('wearer', 'ultimate')
    t.use('wearer', 'heal')
    expect(t.battle.skillPoints).toBe(5)
  })
  it('an ally\'s Ultimate pays nothing', () => {
    const t = setup()
    t.use('dps', 'heal')
    expect(t.battle.skillPoints).toBe(3)
  })
  it('does nothing for a wearer of another Path', () => {
    const t = setup({ path: 'Hunt' })
    t.turn('wearer', () => t.use('wearer', 'nothing'))
    t.use('wearer', 'heal')
    expect(t.battle.skillPoints).toBe(3)
    t.turn('dps', () => expect(t.buffed('dps')).toBe(false))
  })
})

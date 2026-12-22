import { describe, expect, it } from 'vitest'
import type { Kit } from '../kits/kit'
import { DazzledByAFloweryWorld } from './dazzledByAFloweryWorld'
import { battleOf, memberOf, noCone, recordingKernel, scriptedKit } from './setTestKit'

const turn = { unit: 'a', serial: 1, index: 1, at: 0, cycle: 1 }
const elationKit = (key: string): Kit => ({ ...scriptedKit(key), path: 'Elation' })

/** `wearers` wear the cone; `elation` of the team's characters are Elation (the wearers first). */
function setup(options: { wearers?: number, elation?: number } = {}) {
  const wearers = options.wearers ?? 1
  const elation = options.elation ?? 1
  const members = ['a', 'b', 'c', 'd'].map((key, i) => {
    const kit = i < elation ? elationKit(key) : scriptedKit(key)
    const m = memberOf(key, kit)
    return i < wearers ? { ...m, equipment: { lightCone: DazzledByAFloweryWorld, sets: [] } } : { ...m, equipment: { lightCone: noCone, sets: [] } }
  })
  const battle = battleOf(members, [], recordingKernel().kernel, { start: { energy: 0, skillPoints: 5, techniques: false } })
  const cone = (key: string) => battle.member(key).equipmentInstances[0]!
  const own = (key = 'a') => cone(key).attackerState!('enemy1').lightConeConditionals!
  const given = (key = 'a') => cone(key).teammateState!(battle.member('d'), 'enemy1').lightConeConditionals!
  /** Consumes `n` Skill Points as `by`, refilling first so there is always enough. */
  const spend = (n: number, by = 'a') => {
    battle.gainSkillPoints(8)
    battle.spendSkillPoints(n, by)
  }
  const nextTurn = () => battle.timeline.bus.emit('turnStart', turn)
  return { battle, own, given, spend, nextTurn }
}

describe('Dazzled by a Flowery World', () => {
  it.each([[1, 6], [2, 7], [3, 8], [4, 8]])('raises the limit by 1 per Elation character, at most 3 (%i: %i)', (elation, max) => {
    expect(setup({ elation }).battle.maxSkillPoints).toBe(max)
  })

  it('two wearers raise it once', () => {
    expect(setup({ wearers: 2, elation: 2 }).battle.maxSkillPoints).toBe(7)
  })

  it('the raise goes when the only wearer is downed', () => {
    const t = setup({ elation: 2 })
    Object.assign(t.battle.party.get('a'), { downed: true })
    t.battle.timeline.bus.emit('unitDowned', { unit: 'a' } as never)
    expect(t.battle.maxSkillPoints).toBe(5)
  })

  it('a DEF-ignore stack per point the wearer consumes, at most 4, kept across turns', () => {
    const t = setup()
    expect(t.own().spConsumedStacks).toBe(0)
    t.spend(1)
    t.spend(1, 'b')
    expect(t.own().spConsumedStacks).toBe(1)
    t.nextTurn()
    t.spend(2)
    expect(t.own().spConsumedStacks).toBe(3)
    t.spend(3)
    expect(t.own().spConsumedStacks).toBe(4)
  })

  it('gaining points is not consuming', () => {
    const t = setup()
    t.battle.spendSkillPoints(5, 'b')
    t.battle.gainSkillPoints(4, 'a')
    expect(t.own().spConsumedStacks).toBe(0)
  })

  it('Stream Promo needs 4 in one turn, and then stays', () => {
    const t = setup()
    t.spend(3)
    t.nextTurn()
    t.spend(1)
    expect(t.own().elationBuff).toBe(false)
    expect(t.given().elationBuff).toBe(false)
    t.spend(3)
    expect(t.own().elationBuff).toBe(true)
    expect(t.given().elationBuff).toBe(true)
    t.nextTurn()
    expect(t.given().elationBuff).toBe(true)
  })

  it('two wearers with Stream Promo give it once', () => {
    const t = setup({ wearers: 2 })
    t.spend(4, 'b')
    expect(t.given('b').elationBuff).toBe(true)
    t.spend(4, 'a')
    expect(t.given('a').elationBuff).toBe(true)
    expect(t.given('b').elationBuff).toBe(false)
    expect(t.own('b').elationBuff).toBe(false)
  })

  it('a downed wearer gives nothing', () => {
    const t = setup()
    t.spend(4)
    Object.assign(t.battle.party.get('a'), { downed: true })
    expect(t.given().elationBuff).toBe(false)
  })
})

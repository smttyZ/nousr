import { describe, expect, it, vi } from 'vitest'
import { Ally, field, type FieldMember } from '../kits/yanqingBatchTestKit'
import type { Kit } from '../kits/kit'
import { sleepBuffId, SleepLikeTheDead } from './sleepLikeTheDead'

/** A wearer whose actions attack with `hits` hits each. */
const attacker = (path: Kit['path'], hits = 1): Kit => ({
  ...Ally,
  path,
  create: (battle, self) => {
    const attack = (name: string, ability: string, scaling = 1) => ({
      kind: 'basic' as const,
      canUse: () => true,
      use: () =>
        battle.performAction(self.key, name, 'basic', () => {
          battle.attack({ attacker: self.key, ability, parts: [{ shape: 'single', scaling, hit: 0, toughnessHits: Array<number>(hits).fill(1 / hits) }] })
        }),
    })
    return {
      actions: { basic: attack('basic', 'BASIC'), skill: attack('skill', 'SKILL'), ultimate: attack('ult', 'ULT'), fua: attack('fua', 'FUA'), tech: attack('tech', 'BASIC', 0) },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

function setup(cr = 0.5, path: Kit['path'] = 'Hunt', hits = 1, superimposition = 1) {
  const member: FieldMember = { key: 'w', kit: attacker(path, hits), superimposition, equipment: { lightCone: SleepLikeTheDead, sets: [] } }
  return field([member], { combat: { CR: cr } })
}
type T = ReturnType<typeof setup>
const buff = (t: T) => t.battle.presence('w', sleepBuffId('w'))

describe('Sleep Like the Dead', () => {
  it('a Basic ATK or Skill that does not CRIT gives the buff by that chance', () => {
    for (const action of ['basic', 'skill']) {
      const t = setup(0.7)
      t.use(action)
      expect(buff(t)).toBeCloseTo(0.3, 9)
    }
  })

  it('any of several hits counts', () => {
    const t = setup(0.5, 'Hunt', 3)
    t.use('basic')
    expect(buff(t)).toBeCloseTo(1 - 0.125, 9)
  })

  it('not for an Ultimate, a Follow-Up or an attack of no damage, nor with certain CRIT', () => {
    for (const action of ['ultimate', 'fua', 'tech']) {
      const t = setup(0)
      t.use(action)
      expect(buff(t)).toBe(0)
    }
    const sure = setup(1)
    sure.use('basic')
    expect(buff(sure)).toBe(0)
  })

  it('switches Fribbels on when the buff is there for certain', () => {
    const t = setup(0)
    const state = () => t.battle.member('w').equipmentInstances[0]!.attackerState!('enemy1').lightConeConditionals
    expect(state()).toEqual({ missedCritCrBuff: false })
    t.use('basic')
    expect(state()).toEqual({ missedCritCrBuff: true })
  })

  it('lasts to the end of the next turn; the next trigger comes on the 4th turn after', () => {
    const t = setup(0)
    // The trigger is inside turn 1001, the first one t.turn() ends.
    vi.spyOn(t.battle.timeline, 'activeTurn', 'get').mockReturnValue({ unit: 'w', serial: 1001 } as never)
    t.use('basic')
    t.turn()
    expect(buff(t)).toBe(1)
    t.turn()
    expect(buff(t)).toBe(0)
    // Turns N+2 and N+3 are still cooling.
    for (let i = 0; i < 2; i++) {
      t.use('basic')
      expect(buff(t)).toBe(0)
      t.turn()
    }
    t.use('basic')
    expect(buff(t)).toBe(1)
  })

  it('a partial trigger leaves the rest of the chance free to trigger', () => {
    // CRIT Rate 0.5 reported, buff included: the chance without it is what counts.
    const t = setup(0.5)
    t.use('basic')
    t.use('basic')
    // First 0.5; then the free 0.5 with CR 0.5 - 0.36 x 0.5 = 0.32.
    expect(buff(t)).toBeCloseTo(0.5 + 0.5 * 0.68, 9)
  })

  it('does nothing for another Path', () => {
    const t = setup(0, 'Destruction')
    t.use('basic')
    expect(buff(t)).toBe(0)
  })

  it('takes superimpositions 1 to 5 only', () => {
    expect(() => setup(0, 'Hunt', 1, 6)).toThrow(/1 to 5/)
  })
})

describe('Sleep Like the Dead countdown phase', () => {
  it('counts at the turn end', () => {
    const t = setup(0)
    t.use('basic')
    expect(t.countdown(() => buff(t) === 1, 1)).toEqual([true, false])
  })
})

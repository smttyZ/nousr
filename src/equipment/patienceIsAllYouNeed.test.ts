import { describe, expect, it } from 'vitest'
import { Ally, member, setup } from '../kits/dotTrioTestKit'
import type { Kit } from '../kits/kit'
import { ERODE, PatienceIsAllYouNeed } from './patienceIsAllYouNeed'

const Wearer: Kit = { ...Ally, characterId: 'w', path: 'Nihility' }
const erode = `${ERODE}:w`

function team(kit: Kit = Wearer, superimposition = 1, enemyCount = 1) {
  const base = member('w', kit, 0, { equipment: { lightCone: PatienceIsAllYouNeed, sets: [] } })
  base.kernel = { ...base.kernel, unit: { ...base.kernel.unit, lightConeId: '23006', superimposition } }
  return setup([base, member('a', Ally)], { enemyCount })
}
const stacks = (t: ReturnType<typeof team>) => t.requests.filter((r) => r.attacker.characterId === 'w').at(-1)!.attacker.lightConeConditionals!.spdStacks
const speed = (t: ReturnType<typeof team>) => t.battle.timeline.modifiers.get('w', 'lightcone.23006.speed:w')?.spdPct

describe('Patience Is All You Need (23006)', () => {
  it('SPD +4.8% after each attack, at most 3 stacks; the attack that earns a stack does not have it', () => {
    const t = team()
    t.use('w')
    expect(stacks(t)).toBe(0)
    expect(speed(t)).toBeCloseTo(0.048, 12)
    for (const expected of [1, 2, 3, 3]) {
      t.use('w')
      expect(stacks(t)).toBe(expected)
    }
    expect(speed(t)).toBeCloseTo(3 * 0.048, 12)
  })

  it('superimposition 5: 8% SPD and 100% ATK', () => {
    const t = team(Wearer, 5)
    t.use('w')
    expect(speed(t)).toBeCloseTo(0.08, 12)
    expect(t.during(() => t.turn(t.battle.primary)).map((d) => d.scaling)).toEqual([1])
  })

  it('Additional DMG, a buff and a teammate\'s attack give no stack', () => {
    const t = team()
    t.use('w', 'additional')
    t.use('w', 'buff')
    t.use('a')
    expect(speed(t)).toBeUndefined()
    expect(t.held(erode)).toBeDefined()
  })

  it('Erode: on every enemy hit, a 1-turn Shock DoT of 60% that ticks before it ends', () => {
    const t = team(Wearer, 1, 3)
    t.use('w', 'aoe')
    for (const enemy of t.battle.enemies.ids) expect(t.held(erode, enemy)).toMatchObject({ debuff: true, turnsLeft: 1, duration: { tick: 'turnStart' } })
    expect(t.battle.dots.chance(t.battle.primary, 'shock')).toBe(1)
    const events = t.during(() => t.turn(t.battle.primary))
    expect(events.map((d) => d.scaling)).toEqual([0.6])
    expect(t.held(erode)).toBeUndefined()
  })

  it('does not refresh Erode while it is up, and a teammate\'s hit gives none', () => {
    const t = team()
    t.use('a')
    expect(t.held(erode)).toBeUndefined()
    t.use('w')
    const first = t.held(erode)
    t.use('w')
    expect(t.held(erode)).toBe(first)
  })

  it('does nothing for a wearer who is not Nihility', () => {
    const t = team({ ...Wearer, path: 'Destruction' })
    t.use('w')
    t.use('w')
    expect(t.held(erode)).toBeUndefined()
    expect(speed(t)).toBeUndefined()
    expect(stacks(t)).toBe(0)
  })

  it('refuses a Nihility wearer who is not Lightning', () => {
    expect(() => team({ ...Wearer, element: 'Wind' })).toThrow(/Erode/)
  })
})

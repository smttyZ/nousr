import { describe, expect, it } from 'vitest'
import { SomethingIrreplaceable } from './somethingIrreplaceable'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'

const stats = { ATK: 1000, DEF: 0, HP: 1e9, SPD: 100, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 }

function setup(superimposition = 1) {
  const wearer = memberOf('me', scriptedKit('me'))
  wearer.equipment = { lightCone: SomethingIrreplaceable, sets: [] }
  wearer.kernel = { ...wearer.kernel, unit: { ...wearer.kernel.unit, superimposition } }
  const battle = battleOf([wearer], [idle('me')], recordingKernel(() => stats).kernel)
  const state = () => battle.member('me').equipmentInstances[0]!.attackerState!(battle.primary)
  const dmg = () => state().injectedBuffs?.[0]?.value ?? 0
  const hit = (hits = 1) => battle.timeline.bus.emit('allyHit', { unit: 'me', enemy: 'enemy1', attack: 'strike', hits, damage: 0 })
  const healed: number[] = []
  battle.timeline.bus.on('healed', (h) => healed.push(h.amount))
  battle.party.consumeHp('me', 1e6)
  const turnEnd = (unit: string) => battle.timeline.bus.emit('turnEnd', { unit, serial: 1, index: 1, at: 0, cycle: 1 })
  return { battle, state, dmg, hit, healed, turnEnd }
}

describe('Something Irreplaceable', () => {
  it('nothing before being hit, and the Fribbels switch is off', () => {
    const t = setup()
    expect(t.dmg()).toBe(0)
    expect(t.state().lightConeConditionals).toEqual({ dmgBuff: false })
  })

  it('being hit: heals 8% ATK and gives +24% DMG until the wearer\'s turn ends', () => {
    const t = setup()
    t.hit()
    expect(t.healed).toEqual([80])
    expect(t.dmg()).toBeCloseTo(0.24, 9)
    t.turnEnd('enemy1')
    expect(t.dmg()).toBeCloseTo(0.24, 9)
    t.turnEnd('me')
    expect(t.dmg()).toBe(0)
  })

  it('a chance of being hit: the heal and the DMG at that chance, two chances combining', () => {
    const t = setup()
    t.hit(0.5)
    expect(t.healed).toEqual([40])
    expect(t.dmg()).toBeCloseTo(0.12, 9)
    t.hit(0.5)
    expect(t.dmg()).toBeCloseTo(0.18, 9)
  })

  it('S5: 12% ATK and +40%; a bad superimposition throws', () => {
    const t = setup(5)
    t.hit()
    expect(t.healed).toEqual([120])
    expect(t.dmg()).toBeCloseTo(0.4, 9)
    expect(() => setup(6)).toThrow(/superimposition/)
  })

  it('heals once per turn', () => {
    const t = setup()
    let serial = 1
    Object.defineProperty(t.battle.timeline, 'activeTurn', { get: () => ({ serial }), configurable: true })
    t.hit()
    t.hit()
    expect(t.healed).toEqual([80])
    serial = 2
    t.hit()
    expect(t.healed).toEqual([80, 80])
  })

  it('another ally\'s hit does nothing', () => {
    const t = setup()
    t.battle.timeline.bus.emit('allyHit', { unit: 'other', enemy: 'enemy1', attack: 'strike', hits: 1, damage: 0 })
    expect(t.dmg()).toBe(0)
    expect(t.healed).toEqual([])
  })
})

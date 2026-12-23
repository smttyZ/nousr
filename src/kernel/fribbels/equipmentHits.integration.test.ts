import { describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import type { CopiedExtraHit, ExtraHit, InjectedBuff, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Hits that equipment adds, against the real Fribbels kernel. */

const kernel = new FribbelsKernel()
const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 5, [Stats.CD]: 10 },
}
const unit = (characterId: string, lightConeId: string, superimposition: number, lightConeConditionals: KernelUnit['lightConeConditionals']): KernelUnit =>
  ({ characterId, eidolon: 0, lightConeId, superimposition, ...(lightConeConditionals && { lightConeConditionals }) })

describe('Hidden Shadow and We Will Meet Again: our extra hit is priced as the hit Fribbels\' own switch adds', () => {
  const atk: ExtraHit = { id: 'x', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }
  it.each([
    ['20018', 'basicAtkBuff', 'BASIC', 1, 0.6], ['20018', 'basicAtkBuff', 'BASIC', 5, 1.2],
    ['21029', 'extraDmgProc', 'BASIC', 1, 0.48], ['21029', 'extraDmgProc', 'SKILL', 5, 0.96],
  ] as const)('%s, %s on %s at S%i: %f of ATK', (id, key, ability, s, multiple) => {
    const theirs = kernel.actionDamage({ attacker: unit('1108', id, s, { [key]: true }), teammates: [], build })
    const without = kernel.actionDamage({ attacker: unit('1108', id, s, { [key]: false }), teammates: [], build })
    const ours = kernel.actionDamage({ attacker: unit('1108', id, s, { [key]: false }), teammates: [], build, extraHits: [atk] })
    expect(theirs.hits[ability]).toHaveLength(without.hits[ability]!.length + 1)
    const appended = theirs.hits[ability]!.at(-1)!
    expect(appended.scaling).toBeCloseTo(multiple, 10)
    expect(ours.hits.EXTRA![0]!.damage * multiple).toBeCloseTo(appended.damage, 6)
    expect(ours.hits[ability]).toEqual(without.hits[ability])
  })
})

describe('a copied hit', () => {
  const MARCH = '1001'
  const copy = (spec: Partial<CopiedExtraHit>): CopiedExtraHit =>
    ({ id: 'x', damageType: 'SAME', copyOf: { ability: 'ULT', hit: 0 }, scalingStat: 'ATK', multiple: 1, ...spec })
  const ask = (characterId: string, extraHits?: ExtraHit[], injectedBuffs?: InjectedBuff[]) =>
    kernel.actionDamage({ attacker: unit(characterId, '21030', 5, undefined), teammates: [], build, ...(extraHits && { extraHits }), ...(injectedBuffs && { injectedBuffs }) })
  const one = (characterId: string, spec: Partial<CopiedExtraHit>, buffs?: InjectedBuff[]) => ask(characterId, [copy(spec)], buffs).hits.EXTRA![0]!.damage

  it('SAME on the copied hit\'s own stat is that hit\'s own price', () => {
    const { hits } = ask(MARCH)
    const ult = hits.ULT![0]!
    expect(one(MARCH, { multiple: ult.scaling! })).toBeCloseTo(ult.damage, 6)
  })

  it('SAME on DEF is the same price for each point of DEF', () => {
    const { stats } = ask(MARCH)
    expect(one(MARCH, { scalingStat: 'DEF' }) / stats.DEF).toBeCloseTo(one(MARCH, {}) / stats.ATK, 8)
    expect(one(MARCH, { scalingStat: 'FLAT' })).toBeCloseTo(one(MARCH, {}) / stats.ATK, 8)
  })

  it('SAME takes the buffs for its ability and damage type, and no other\'s', () => {
    const buff = (more: Partial<InjectedBuff>): InjectedBuff => ({ stat: 'DMG_PERCENT', value: 1, target: 'self', ...more })
    const plain = one(MARCH, {})
    expect(one(MARCH, {}, [buff({ abilityKind: 'ULT' })])).toBeGreaterThan(plain * 1.3)
    expect(one(MARCH, {}, [buff({ damageType: 'ULT' })])).toBeGreaterThan(plain * 1.3)
    expect(one(MARCH, {}, [buff({ damageType: 'ADDITIONAL' })])).toBeCloseTo(plain, 8)
    expect(one(MARCH, {}, [buff({ abilityKind: 'BASIC' })])).toBeCloseTo(plain, 8)
  })

  it('changes nothing else in the answer', () => {
    const before = ask(MARCH)
    const { hits, damage, stats } = ask(MARCH, [copy({ scalingStat: 'DEF' })])
    const { EXTRA: _hit, ...otherHits } = hits
    const { EXTRA: _damage, ...otherDamage } = damage
    expect([otherHits, otherDamage, stats]).toEqual([before.hits, before.damage, before.stats])
  })

  it('keeps the request\'s order next to hits of other kinds', () => {
    const additional: ExtraHit = { id: 'a', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 0.5 }
    const { hits } = ask(MARCH, [additional, copy({ multiple: 3 }), { ...additional, id: 'b', multiple: 0.25 }])
    expect(hits.EXTRA!.map((h) => h.scaling)).toEqual([0.5, 3, 0.25])
  })

  it('ADDITIONAL_OF a memosprite\'s hit is the memosprite\'s own damage: its stats, and memosprite DMG buffs', () => {
    const AGLAEA = '1402'
    const memo = (scalingStat: CopiedExtraHit['scalingStat']) => one(AGLAEA, { damageType: 'ADDITIONAL_OF', copyOf: { ability: 'MEMO_SKILL', hit: 0 }, scalingStat })
    const own = (scalingStat: CopiedExtraHit['scalingStat']) => one(AGLAEA, { damageType: 'ADDITIONAL_OF', copyOf: { ability: 'BASIC', hit: 0 }, scalingStat })
    const { stats } = ask(AGLAEA)
    expect(own('HP') / own('FLAT')).toBeCloseTo(stats.HP, 4)
    // The Garmentmaker's Max HP (Fribbels' file: 66% of Aglaea's plus 720), not Aglaea's.
    expect(memo('HP') / memo('FLAT')).toBeCloseTo(0.66 * stats.HP + 720, 3)
    const buffed = (ability: string) =>
      one(AGLAEA, { damageType: 'ADDITIONAL_OF', copyOf: { ability, hit: 0 }, scalingStat: 'FLAT' }, [{ stat: 'DMG_PERCENT', value: 1, target: 'selfAndMemosprite', damageType: 'MEMO' }])
    expect(buffed('MEMO_SKILL')).toBeGreaterThan(memo('FLAT') * 1.3)
    expect(buffed('BASIC')).toBeCloseTo(own('FLAT'), 8)
  })

  it('refuses a hit that does not exist, heals, or cannot be added to', () => {
    expect(() => one(MARCH, { copyOf: { ability: 'ULT', hit: 7 } })).toThrow(/ULT hit 7 does not exist/)
    expect(() => one(MARCH, { copyOf: { ability: 'NOPE', hit: 0 } })).toThrow(/missing: x/)
    expect(() => one('1105', { copyOf: { ability: 'SKILL_HEAL', hit: 0 } })).toThrow(/not a damage hit/)
    expect(() => one(MARCH, { copyOf: { ability: 'BREAK', hit: 0 } })).toThrow(/not a direct damage hit/)
  })
})

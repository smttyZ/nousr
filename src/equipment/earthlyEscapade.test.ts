import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { EarthlyEscapade } from './earthlyEscapade'
import { KnightOfPurityPalace } from './knightOfPurityPalace'

const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const idle: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Quantum',
  maxEnergy: 0,
  create: () => ({ actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } }, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member = (key: string, superimposition: number, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key,
  kit: idle,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: 'ally', lightConeId: '23021', eidolon: 0, superimposition }, build: noBuild },
  ...extra,
})

function setup(superimposition = 1, set4?: 2 | 4) {
  const members = [
    member('me', superimposition, {
      equipment: { lightCone: EarthlyEscapade, sets: set4 ? [{ module: KnightOfPurityPalace, pieces: set4 }] : [] },
    }),
    member('mate', 1),
  ]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel: { actionDamage: () => fakeResult({}) },
  })
  const maskId = 'lightcone.23021.mask:me'
  const mask = () => battle.timeline.modifiers.get('me', maskId)
  const instance = EarthlyEscapade.create(battle, battle.member('me'))
  const told = (key: string) => instance.teammateState!(battle.member(key), battle.primary).lightConeConditionals!.maskActive
  return { battle, mask, instance, told, maskId }
}

describe('Earthly Escapade', () => {
  it('Mask for 3 turns of the wearer at the start, for teammates only', () => {
    const t = setup()
    expect(t.mask()).toMatchObject({ turnsLeft: 3, duration: { tick: 'turnEnd', clock: 'me' } })
    expect(t.told('mate')).toBe(true)
    expect(t.told('me')).toBe(false)
    expect(t.instance.attackerState!(t.battle.primary).lightConeConditionals).toEqual({ maskActive: false })
  })

  it('4 Radiant Flames renew Mask for 4 turns; overflow counts', () => {
    const t = setup()
    t.battle.timeline.modifiers.remove('me', t.maskId)
    for (let i = 0; i < 3; i++) t.battle.gainSkillPoints(1, 'me')
    expect(t.mask()).toBeUndefined()
    t.battle.gainSkillPoints(1, 'me')
    expect(t.mask()).toMatchObject({ turnsLeft: 4 })
    t.battle.timeline.modifiers.remove('me', t.maskId)
    // Points that exceed the limit count as recovered.
    t.battle.gainSkillPoints(1, 'me')
    t.battle.gainSkillPoints(3, 'me')
    expect(t.mask()).toMatchObject({ turnsLeft: 4 })
  })

  it('the excess of one recovery is lost', () => {
    const t = setup()
    t.battle.timeline.modifiers.remove('me', t.maskId)
    t.battle.gainSkillPoints(6, 'me')
    expect(t.mask()).toBeDefined()
    t.battle.timeline.modifiers.remove('me', t.maskId)
    for (let i = 0; i < 2; i++) t.battle.gainSkillPoints(1, 'me')
    expect(t.mask()).toBeUndefined()
  })

  it("does not count another character's recovery or spending", () => {
    const t = setup()
    t.battle.timeline.modifiers.remove('me', t.maskId)
    t.battle.gainSkillPoints(5, 'mate')
    t.battle.spendSkillPoints(5, 'me')
    t.battle.gainSkillPoints(3, 'me')
    expect(t.mask()).toBeUndefined()
  })

  it('goes with the wearer and rejects a bad superimposition', () => {
    const t = setup()
    t.battle.timeline.bus.emit('unitDowned', { unit: 'me', at: 0 })
    expect(t.told('mate')).toBe(false)
    expect(() => setup(6)).toThrow(/superimposition/)
  })
})

describe('Knight of Purity Palace', () => {
  it('4 pieces: a Shield from the wearer stops the run, another source does not', () => {
    const t = setup(1, 4)
    expect(() => t.battle.party.setShield('mate', 'k', 10, 'mate')).not.toThrow()
    expect(() => t.battle.party.setShield('mate', 'k2', 10, 'me')).toThrow(/NOT MODELLED/)
  })

  it('2 pieces: nothing', () => {
    const t = setup(1, 2)
    expect(() => t.battle.party.setShield('mate', 'k', 10, 'me')).not.toThrow()
  })
})

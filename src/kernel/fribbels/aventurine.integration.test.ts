import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { InherentlyUnjustDestiny } from '../../equipment/inherentlyUnjustDestiny'
import { Aventurine, aventurineScalings, SHIELD_KEY } from '../../kits/aventurine'
import type { Kit } from '../../kits/kit'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Aventurine through the real kernel: his Basic ATK, Ultimate and Follow-Up ATK, and a teammate's hit, are Fribbels' numbers for
 * the same state (written here from the in-game text), his shields are the text's share of the kernel's DEF, and the draft
 * standard build loads.
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.DEF_P,
  feet: Stats.SPD,
  planarSphere: Stats.DEF_P,
  linkRope: Stats.DEF_P,
  substatRolls: { [Stats.DEF_P]: 6, [Stats.DEF]: 6, [Stats.CD]: 6 },
}
const profile = loadEnemyProfile('generic-moc')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const stub = (path: Kit['path'], element: Kit['element']): Kit => ({
  characterId: 'stub',
  path,
  element,
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const avUnit = (eidolon: number, lightConeId = '23023'): KernelUnit => ({ characterId: '1304', lightConeId, eidolon, superimposition: 1 })
const ally = (key: string, characterId: string, lightConeId: string, path: Kit['path'], element: Kit['element']): MemberSetup => ({
  key,
  kit: stub(path, element),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 110 },
  kernel: { unit: { characterId, lightConeId, eidolon: 0, superimposition: 1 }, build },
})

function setup(eidolon: number) {
  const members: MemberSetup[] = [
    ally('acheron', '1308', '23024', 'Nihility', 'Lightning'),
    {
      key: 'av',
      kit: Aventurine,
      eidolon,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 3000, baseSpd: 134 },
      kernel: { unit: avUnit(eidolon), build },
      equipment: { lightCone: InherentlyUnjustDestiny, sets: [] },
    },
    ally('tribbie', '1403', '21018', 'Harmony', 'Quantum'),
  ]
  const battle = new Battle({
    members,
    policy: [],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  return { battle, members, dealt, act: battle.member('av').instance.actions }
}

interface State { wager: boolean, unnerved: boolean, e2: boolean, e4: boolean, shielded: number, lcCd: boolean, lcVuln: boolean }
const nothing: State = { wager: false, unnerved: false, e2: false, e4: false, shielded: 0, lcCd: false, lcVuln: false }

function request(members: MemberSetup[], attacker: string, s: State): DamageRequest {
  const me = members.find((m) => m.key === attacker)!
  const eidolon = members.find((m) => m.key === 'av')!.eidolon
  const own = attacker === 'av'
  return {
    attacker: {
      ...me.kernel.unit,
      ...(own && {
        characterConditionals: {
          defToCrBoost: true,
          fuaHitsOnTarget: eidolon >= 4 ? 10 : 7,
          fortifiedWagerBuff: s.wager,
          enemyUnnervedDebuff: s.unnerved,
          e2ResShred: s.e2,
          e4DefBuff: s.e4,
          e6ShieldStacks: s.shielded,
        },
        lightConeConditionals: { shieldCdBuff: s.lcCd, targetVulnerability: s.lcVuln },
      }),
    },
    teammates: members
      .filter((m) => m.key !== attacker)
      .map((m) => ({
        ...m.kernel.unit,
        ...(m.key === 'av' && {
          characterConditionals: { fortifiedWagerBuff: s.wager, enemyUnnervedDebuff: s.unnerved, e2ResShred: s.e2 },
          lightConeConditionals: { targetVulnerability: s.lcVuln },
        }),
      })),
    build: me.kernel.build,
    enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
  }
}

const sum = (dealt: EngineEvents['damageDealt'][], ability: string, attacker: string) =>
  dealt.filter((d) => d.ability === ability && d.attacker === attacker).reduce((total, d) => total + d.damage, 0)

describe('his hits and a teammate\'s, priced as Fribbels prices them', () => {
  it.each([0, 1, 2, 3, 4, 5, 6])('E%i: Basic ATK, Ultimate, Follow-Up ATK, teammate hit and shield size', (eidolon) => {
    const { battle, members, dealt, act } = setup(eidolon)
    const s = aventurineScalings(eidolon)
    const e2 = eidolon >= 2

    act.basic!.use()
    const plain = kernel.actionDamage(request(members, 'av', { ...nothing, e2 }))
    expect(sum(dealt, 'BASIC', 'av')).toBeCloseTo(plain.damage.BASIC!, 6)
    expect(plain.hits.BASIC![0]!.scaling).toBeCloseTo(s.basic, 12)

    act.skill!.use()
    expect(battle.party.shieldOf('acheron', SHIELD_KEY)).toBeCloseTo(s.skillShield.defShare * plain.stats.DEF + s.skillShield.flat, 6)

    const shielded: State = { ...nothing, e2, wager: true, shielded: eidolon >= 6 ? 2 : 0, lcCd: true }
    dealt.length = 0
    battle.party.setEnergy('av', 110)
    act.ultimate!.use()
    const ult = kernel.actionDamage(request(members, 'av', { ...shielded, unnerved: true }))
    expect(sum(dealt, 'ULT', 'av')).toBeCloseTo(ult.damage.ULT!, 6)
    expect(ult.hits.ULT![0]!.scaling).toBeCloseTo(s.ult, 12)

    // A second Ultimate takes Blind Bet past 7: the Follow-Up ATK follows it.
    battle.party.setEnergy('av', 110)
    act.ultimate!.use()
    const e4 = eidolon >= 4
    const fua = kernel.actionDamage(request(members, 'av', { ...shielded, unnerved: true, e4, lcVuln: true }))
    expect(sum(dealt, 'FUA', 'av')).toBeCloseTo(fua.damage.FUA!, 6)
    expect(fua.hits.FUA![0]!.scaling).toBeCloseTo(s.fuaHit * (e4 ? 10 : 7), 12)

    dealt.length = 0
    battle.member('acheron').instance.actions.basic!.use()
    const mate = kernel.actionDamage(request(members, 'acheron', { ...shielded, unnerved: true, lcVuln: true }))
    expect(sum(dealt, 'BASIC', 'acheron')).toBeCloseTo(mate.damage.BASIC!, 6)
    const bare = kernel.actionDamage(request(members, 'acheron', nothing))
    expect(mate.damage.BASIC!).toBeGreaterThan(bare.damage.BASIC!)
  })

  it('an injected DEF% raises DEF and, above 1600 DEF, the CRIT Rate of B1; Moment of Victory\'s 24% is the same DEF as its switch', () => {
    const { members } = setup(0)
    const withCone = (s5: boolean, injected: number): DamageRequest => {
      const r = request(members, 'av', nothing)
      return {
        ...r,
        // Few DEF mains, so the CRIT Rate conversion stays under its 48% cap.
        build: { ...build, body: Stats.CD, planarSphere: Stats.Imaginary_DMG, substatRolls: {} },
        attacker: { ...r.attacker, ...avUnit(0, '23005'), lightConeConditionals: { selfAttackedDefBuff: s5 } },
        ...(injected > 0 && { injectedBuffs: [{ stat: 'DEF_PERCENT' as const, value: injected, target: 'self' as const, label: 't' }] }),
      }
    }
    const off = kernel.actionDamage(withCone(false, 0)).stats
    const bySwitch = kernel.actionDamage(withCone(true, 0)).stats
    const injected = kernel.actionDamage(withCone(false, 0.24)).stats
    expect(injected.DEF).toBeCloseTo(bySwitch.DEF, 4)
    expect(injected.DEF).toBeGreaterThan(off.DEF + 100)
    expect(injected.CR).toBeCloseTo(bySwitch.CR, 4)
    expect(off.DEF).toBeGreaterThan(1600)
    expect(injected.CR).toBeGreaterThan(off.CR)
  })
})

describe('the draft standard build', () => {
  it('loads, reaches 133.34 SPD and prices his Basic ATK', () => {
    const resolved = resolveStandardBuild(loadStandardBuild('1304', 0), { spd: (b) => kernel.basicStats(avUnit(0), b).SPD })
    expect(kernel.basicStats(avUnit(0), resolved.build).SPD).toBeGreaterThanOrEqual(133.34)
    expect(kernel.actionDamage({ attacker: avUnit(0), teammates: [], build: resolved.build }).damage.BASIC).toBeGreaterThan(0)
  })
})

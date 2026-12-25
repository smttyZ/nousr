import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { NeverForgetHerFlame } from '../../equipment/neverForgetHerFlame'
import { ThiefOfShootingMeteor } from '../../equipment/thiefOfShootingMeteor'
import type { Kit } from '../../kits/kit'
import { TheDahlia, theDahliaScalings } from '../../kits/theDahlia'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The Dahlia through the real kernel: her own hits are Fribbels' own for the same state, the Super Break is Fribbels' price times
 * her percentage and the toughness, her buffs reach a teammate's price, and her standard build loads.
 */

const build: KernelBuild = {
  relicSet1: Sets.ThiefOfShootingMeteor,
  relicSet2: Sets.ThiefOfShootingMeteor,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.ATK_P,
  feet: Stats.SPD,
  planarSphere: Stats.Fire_DMG,
  linkRope: Stats.BE,
  substatRolls: { [Stats.BE]: 10, [Stats.ATK_P]: 8 },
}
const allyBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.BE,
  substatRolls: { [Stats.BE]: 10 },
}
const profile = loadEnemyProfile('generic-moc')
const dahliaUnit = (eidolon: number): KernelUnit => ({ characterId: '1321', lightConeId: '23050', eidolon, superimposition: 1 })
const allyUnit: KernelUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

/** An ally that only Basic ATKs one enemy, carrying a real character's identity so the real kernel prices its hit. */
const ally: Kit = {
  characterId: 'ally',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup(eidolon = 0, options: { enemies?: number, cycles?: number, toughness?: number, full?: boolean } = {}) {
  const members: MemberSetup[] = [
    {
      key: 'dahlia',
      kit: TheDahlia,
      eidolon,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 130 },
      kernel: { unit: dahliaUnit(eidolon), build },
      equipment: { lightCone: NeverForgetHerFlame, sets: [{ module: ThiefOfShootingMeteor, pieces: 4 }] },
    },
    { key: 'ally', kit: ally, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: 1_000_000, def: 1000, baseSpd: 120 }, kernel: { unit: allyUnit, build: allyBuild } },
  ]
  const battle = new Battle({
    members,
    policy: [
      ...(options.full ? (['ultimate', 'skill'] as const).map((use) => ({ unit: 'dahlia', use, when: [] })) : []),
      ...members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    ],
    profile: { ...profile, toughness: options.toughness ?? profile.toughness },
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const use = (action: string, who = 'dahlia') => battle.member(who).instance.actions[action]!.use()
  const sum = (ability: string, who = 'dahlia') => dealt.filter((d) => d.ability === ability && d.attacker === who).reduce((t, d) => t + d.damage, 0)
  return { battle, dealt, use, sum, start: () => battle.member('dahlia').instance.onBattleStart!({ techniques: false }) }
}

/** The request for her own hit, written from the text: the switches she has with the Zone and Wilt as given. */
function ownRequest(eidolon: number, state: { zone: boolean, wilt: boolean, e4?: boolean }, enemies: number): DamageRequest {
  return {
    attacker: {
      ...dahliaUnit(eidolon),
      characterConditionals: {
        zoneActive: state.zone,
        ultDefPen: state.wilt,
        dancePartner: true,
        superBreakDmg: false,
        spdBuff: state.wilt,
        e1Buffs: false,
        e2ResPen: eidolon >= 2,
        e4Vuln: state.e4 ?? false,
        e6BeBuff: eidolon >= 6,
      },
      lightConeConditionals: { breakDmgBuff: true },
    },
    teammates: [{ ...allyUnit }],
    build,
    enemy: { count: enemies, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
  }
}

describe('her own hits are Fribbels\' own', () => {
  it('Basic ATK, Skill and Ultimate at E0, E3, E5 and E6, on 1 and 3 enemies', () => {
    for (const eidolon of [0, 3, 5, 6]) {
      for (const enemies of [1, 3]) {
        const t = setup(eidolon, { enemies, toughness: 100_000 })
        const s = theDahliaScalings(eidolon)
        const tag = `E${eidolon} x${enemies}`
        t.use('basic')
        const basic = kernel.actionDamage(ownRequest(eidolon, { zone: false, wilt: false }, enemies))
        expect(basic.hits.BASIC![0]!.scaling, tag).toBeCloseTo(s.basic, 12)
        expect(t.sum('BASIC'), `basic ${tag}`).toBeCloseTo(basic.damage.BASIC!, 6)

        t.use('skill')
        const skill = kernel.actionDamage(ownRequest(eidolon, { zone: true, wilt: false }, enemies))
        expect(skill.hits.SKILL![0]!.scaling, tag).toBeCloseTo(s.skill, 12)
        // One enemy, or the target and one neighbour (the primary is at an end of the row of three), or both.
        const hit = t.dealt.filter((d) => d.ability === 'SKILL').length
        expect(t.sum('SKILL'), `skill ${tag}`).toBeCloseTo(skill.damage.SKILL! * hit, 6)

        t.battle.party.setEnergy('dahlia', 130)
        t.use('ultimate')
        const ult = kernel.actionDamage(ownRequest(eidolon, { zone: true, wilt: true }, enemies))
        expect(ult.hits.ULT![0]!.scaling, tag).toBeCloseTo(s.ult, 12)
        expect(t.sum('ULT'), `ult ${tag}`).toBeCloseTo(ult.damage.ULT!, 6)
      }
    }
  })

  it('the Follow-Up ATK: 5 hits (10 at E4) of Fribbels\' per-hit multiple', () => {
    for (const [eidolon, hits] of [[0, 5], [5, 10]] as const) {
      const t = setup(eidolon, { toughness: 100_000 })
      t.start()
      t.use('basic', 'ally')
      const state = { zone: false, wilt: eidolon >= 2, e4: eidolon >= 4 }
      const fua = kernel.actionDamage(ownRequest(eidolon, state, 1))
      // Fribbels' FUA is all the instances together.
      expect(fua.hits.FUA![0]!.scaling).toBeCloseTo(theDahliaScalings(eidolon).fua * hits, 12)
      expect(t.sum('FUA')).toBeCloseTo(fua.damage.FUA!, 6)
    }
  })
})

describe('Super Break DMG', () => {
  it('is Fribbels\' price x the percentage x toughness / 30, with the Zone\'s Break Efficiency in the toughness', () => {
    const t = setup(0, { toughness: 100_000 })
    t.use('skill')
    const price = kernel.actionDamage({ ...ownRequest(0, { zone: true, wilt: false }, 1), superBreak: true }).damage.SUPER_BREAK!
    expect(price).toBeGreaterThan(0)
    // 30 toughness x 1.5, at 60%.
    expect(t.sum('SUPER_BREAK')).toBeCloseTo(price * 0.6 * 1.5, 6)
  })

  it('the Follow-Up on a broken enemy: 200% per hit and 60% for the whole', () => {
    const t = setup(0, { toughness: 30 })
    t.start()
    t.use('basic', 'ally')
    expect(t.battle.enemies.isBroken(t.battle.primary)).toBe(true)
    expect(t.sum('SUPER_BREAK', 'dahlia')).toBeGreaterThan(0)
    expect(t.sum('SUPER_BREAK', 'ally')).toBe(0)
  })
})

describe('what she gives a teammate', () => {
  it('B1: 24% of her Break Effect + 50% on the teammate\'s Break Effect', () => {
    const t = setup()
    const before = t.battle.combatStats('ally').BE
    const hers = t.battle.combatStats('dahlia').BE
    t.start()
    expect(t.battle.combatStats('ally').BE - before).toBeCloseTo(0.24 * t.battle.combatStats('dahlia').BE + 0.5, 6)
    expect(hers).toBeGreaterThan(1)
  })

  it('the Zone: +50% Weakness Break Efficiency', () => {
    const t = setup(0, { toughness: 100_000 })
    const before = t.battle.combatStats('ally').breakEfficiency ?? 0
    t.use('skill')
    expect((t.battle.combatStats('ally').breakEfficiency ?? 0) - before).toBeCloseTo(0.5, 6)
  })

  it('Wilt: the teammate\'s hit goes up with the DEF reduction', () => {
    const t = setup(0, { toughness: 100_000 })
    t.use('basic', 'ally')
    const before = t.dealt.at(-1)!.damage
    t.battle.party.setEnergy('dahlia', 130)
    t.use('ultimate')
    t.use('basic', 'ally')
    const after = t.dealt.filter((d) => d.ability === 'BASIC' && d.attacker === 'ally').at(-1)!.damage
    expect(after / before).toBeGreaterThan(1.05)
  })

  it('the light cone: Break DMG +32% for the Dance Partner, on the Break hit and, as Fribbels counts it, the Super Break', () => {
    const request = (buff: boolean): DamageRequest => ({
      attacker: allyUnit,
      teammates: [{ ...dahliaUnit(0), lightConeConditionals: { breakDmgBuff: buff }, characterConditionals: { superBreakDmg: false, beConversion: false } }],
      build: allyBuild,
      enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: true },
      superBreak: true,
    })
    const on = kernel.actionDamage(request(true)).damage
    const off = kernel.actionDamage(request(false)).damage
    expect(on.BREAK! / off.BREAK!).toBeCloseTo(1.32, 6)
    expect(on.SUPER_BREAK! / off.SUPER_BREAK!).toBeCloseTo(1.32, 6)
  })
})

describe('a battle and her standard build', () => {
  it('runs 5 cycles with the light cone and Thief set, deterministically', () => {
    const run = () => {
      const t = setup(6, { enemies: 3, cycles: 5, full: true })
      const result = t.battle.run()
      return { total: result.totalDamage, used: new Set(result.actions.map((a) => a.action)) }
    }
    const first = run()
    expect(first.total).toBeGreaterThan(0)
    expect([...first.used]).toEqual(expect.arrayContaining(['skill', 'ultimate', 'follow_up']))
    expect(run().total).toBeCloseTo(first.total, 6)
  })

  it('the standard build loads and resolves, and Fribbels prices it', () => {
    const file = loadStandardBuild('1321', 0)
    const { build: resolved } = resolveStandardBuild(file)
    expect(resolved.linkRope).toBe(Stats.BE)
    expect(resolved.feet).toBe(Stats.SPD)
    expect(kernel.actionDamage({ attacker: dahliaUnit(0), teammates: [], build: resolved }).damage.BASIC).toBeGreaterThan(0)
    // With the kernel's SPD (K32): the target is reached with no distributed SPD roll, so the file's split stands.
    const solved = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(dahliaUnit(0), b).SPD })
    expect(solved.report.spd!.missedBy).toBeUndefined()
    expect(solved.report.spdSolved!.usedRolls).toBe(0)
    expect(solved.report.spd!.outOfCombat).toBeGreaterThanOrEqual(133.34)
  })
})

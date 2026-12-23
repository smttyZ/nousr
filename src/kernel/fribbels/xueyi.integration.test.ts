import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { SubspaceAscCenter } from '../../equipment/subspaceAscCenter'
import { TaliaKingdomOfBanditry } from '../../equipment/taliaKingdomOfBanditry'
import { UnderTheBlueSky } from '../../equipment/underTheBlueSky'
import { Hook } from '../../kits/hook'
import { Xueyi, xueyiScalings } from '../../kits/xueyi'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageKernel, DamageRequest, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Xueyi, Under the Blue Sky and Subspace ASC Center through the real kernel. */
const profile = loadEnemyProfile('generic-moc')
const build: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
  ornamentSet: Sets.SubspaceASCCenter,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.BE,
  substatRolls: { [Stats.SPD]: 8, [Stats.CR]: 8, [Stats.CD]: 8 },
}
const unit = (eidolon: number) => ({ characterId: '1214', lightConeId: '21019', eidolon, superimposition: 1 })
const enemy = { count: 1, level: profile.level, maxToughness: 10_000, resistance: profile.res, elementalWeak: true, weaknessBroken: false }
const buff = (value: number, target: InjectedBuff['target']): InjectedBuff => ({ stat: 'BREAK_EFFECT', value, target, label: `be ${value}` })

const request = (eidolon: number, extra: Partial<DamageRequest> = {}): DamageRequest => ({
  attacker: { ...unit(eidolon), characterConditionals: { toughnessReductionDmgBoost: 0, fuaHits: 3 }, lightConeConditionals: { defeatedEnemyCrBuff: false } },
  teammates: [],
  build,
  enemy,
  ...extra,
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!

describe('Xueyi: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 3, 5]) {
    it(`E${eidolon}: BASIC, SKILL, ULT and the three hits of the Follow-Up`, () => {
      const s = xueyiScalings(eidolon)
      const r = request(eidolon)
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skillMain, 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      expect(hit(r, 'FUA').scaling).toBeCloseTo(3 * s.fua, 12)
    })
  }
})

describe('Under the Blue Sky on the real kernel', () => {
  it('its CRIT Rate is on by Fribbels\' default and the module\'s switch takes it off', () => {
    const off = request(0)
    const on = request(0, { attacker: { ...off.attacker, lightConeConditionals: { defeatedEnemyCrBuff: true } } })
    expect(hit(on, 'SKILL').damage).toBeGreaterThan(hit(off, 'SKILL').damage * 1.02)
  })
})

describe('Subspace ASC Center on the real kernel', () => {
  const br = (r: DamageRequest) => hit(r, 'BREAK').damage
  const inject = (...injectedBuffs: InjectedBuff[]) => br(request(0, { injectedBuffs }))

  it('the wearer: Fribbels\' 15% is cancelled and the text\'s 18% is what remains', () => {
    const fribbels = br(request(0))
    const cancelled = inject(buff(-0.15, 'team'))
    const ours = inject(buff(0.18, 'team'), buff(-0.15, 'team'))
    /** Break DMG per 1.0 of Break Effect: it is proportional to 1 + BE. */
    const perBe = (fribbels - cancelled) / 0.15
    expect(perBe).toBeGreaterThan(0)
    expect(cancelled / perBe - 1).toBeCloseTo(kernel.basicStats(unit(0), build).BE, 6)
    expect((ours - cancelled) / perBe).toBeCloseTo(0.18, 9)
  })

  it('a teammate of a wearer gets 18% once: no team flag, one injected buff', () => {
    const plain: KernelBuild = { ...build, ornamentSet: Sets.TaliaKingdomOfBanditry, substatRolls: {}, feet: Stats.ATK_P }
    const mate = { characterId: '1109', lightConeId: '21005', eidolon: 0, superimposition: 1 }
    const alone = request(0, { build: plain })
    const withMate = (more: Partial<DamageRequest>, flag?: string) =>
      br(request(0, { build: plain, teammates: [{ ...mate, ...(flag && { teamOrnamentSet: flag }) }], ...more }))
    const none = withMate({})
    const ours = withMate({ injectedBuffs: [buff(0.18, 'team')] })
    const flagged = withMate({}, Sets.SubspaceASCCenter)
    expect(none).toBeCloseTo(br(alone), 6)
    const perBe = (ours - none) / 0.18
    expect(none / perBe - 1).toBeCloseTo(kernel.basicStats(unit(0), plain).BE, 6)
    // What the module never sets: Fribbels' own team form is 15%.
    expect((flagged - none) / perBe).toBeCloseTo(0.15, 9)
  })
})

/** The real kernel, keeping every request. */
function recording() {
  const requests: DamageRequest[] = []
  const wrapped: DamageKernel = {
    actionDamage: (r) => {
      requests.push(structuredClone(r))
      return kernel.actionDamage(r)
    },
  }
  return { wrapped, requests }
}

const xueyi = (eidolon: number, ornament: typeof SubspaceAscCenter): MemberSetup => {
  const b: KernelBuild = { ...build, ornamentSet: ornament.name }
  return {
    key: 'xy',
    kit: Xueyi,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: kernel.basicStats(unit(eidolon), b).SPD },
    kernel: { unit: unit(eidolon), build: b },
    equipment: { lightCone: UnderTheBlueSky, sets: [{ module: GeniusOfBrilliantStars, pieces: 4 }, { module: ornament, pieces: 2 }] },
  }
}

const battleWith = (members: MemberSetup[], k: DamageKernel) =>
  new Battle({ members, policy: [], profile: { ...profile, toughness: 10_000 }, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel: k })

describe('Xueyi through the real kernel', () => {
  for (const eidolon of [0, 6]) {
    it(`E${eidolon}: Basic ATK, Skill, Ultimate and Follow-Up are dealt as Fribbels prices them`, () => {
      const { wrapped } = recording()
      const battle = battleWith([xueyi(eidolon, TaliaKingdomOfBanditry)], wrapped)
      const dealt: EngineEvents['damageDealt'][] = []
      battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
      const total = (run: () => void) => {
        const before = dealt.length
        run()
        const sums: Record<string, number> = {}
        for (const d of dealt.slice(before)) sums[d.ability] = (sums[d.ability] ?? 0) + d.damage
        return sums
      }
      const s = xueyiScalings(eidolon)
      const genius = { 'Genius of Brilliant Stars': true }
      const b: KernelBuild = { ...build, ornamentSet: Sets.TaliaKingdomOfBanditry }
      const expected = (ability: string, ultBoost = 0, e4 = false) => hit(request(eidolon, {
        build: b,
        setConditionals: genius,
        attacker: {
          ...unit(eidolon),
          characterConditionals: { toughnessReductionDmgBoost: ultBoost, fuaHits: 3, beToDmgBoost: true, enemyToughness50: true, e4BeBuff: e4 },
          lightConeConditionals: { defeatedEnemyCrBuff: false },
        },
      }), ability).damage
      const actions = battle.member('xy').instance.actions

      expect(total(() => actions.basic!.use()).BASIC).toBeCloseTo(expected('BASIC'), 3)
      expect(total(() => actions.skill!.use()).SKILL).toBeCloseTo(expected('SKILL'), 3)
      battle.party.setEnergy('xy', 120)
      // 1 + 2 Karma so far, and the Ultimate's 4: 7 of 8, so only E6 (6) launches the Follow-Up here.
      const ult = total(() => actions.ultimate!.use())
      expect(ult.ULT).toBeCloseTo(expected('ULT', s.ultMax, eidolon >= 4), 3)
      const fua = eidolon >= 6 ? ult.FUA : total(() => actions.basic!.use()).FUA
      expect(fua).toBeCloseTo(expected('FUA', 0, eidolon >= 4), 3)
    })
  }

  it('wearing Subspace ASC Center at 145 SPD: runs, and the request carries 18% and the cancel', () => {
    const { wrapped, requests } = recording()
    const battle = battleWith([xueyi(0, SubspaceAscCenter)], wrapped)
    expect(kernel.basicStats(unit(0), build).SPD).toBeGreaterThanOrEqual(145)
    battle.member('xy').instance.actions.basic!.use()
    const attack = requests.at(-1)!
    expect((attack.injectedBuffs ?? []).map((b) => b.value)).toEqual([0.18, -0.15])
  })

  it('beside a wearer (Hook): one 18% on her request, no team flag', () => {
    const { wrapped, requests } = recording()
    const fast: KernelBuild = { ...build, planarSphere: Stats.Fire_DMG, linkRope: Stats.ATK_P, substatRolls: { [Stats.SPD]: 10 } }
    const hookUnit = { characterId: '1109', lightConeId: '21019', eidolon: 0, superimposition: 1 }
    const spd = kernel.basicStats(hookUnit, fast).SPD
    expect(spd).toBeGreaterThanOrEqual(145)
    const hook: MemberSetup = {
      key: 'hk',
      kit: Hook,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: spd },
      kernel: { unit: hookUnit, build: fast },
      equipment: { lightCone: UnderTheBlueSky, sets: [{ module: GeniusOfBrilliantStars, pieces: 4 }, { module: SubspaceAscCenter, pieces: 2 }] },
    }
    const battle = battleWith([xueyi(0, TaliaKingdomOfBanditry), hook], wrapped)
    battle.member('xy').instance.actions.basic!.use()
    const attack = requests.filter((r) => r.attacker.characterId === '1214').at(-1)!
    expect((attack.injectedBuffs ?? []).map((b) => b.value)).toEqual([0.18])
    expect(attack.teammates.every((t) => t.teamOrnamentSet === undefined)).toBe(true)
  })

  it('the shipped standard build loads and prices', () => {
    const file = loadStandardBuild('1214', 0)
    expect(file.name).toBe('Xueyi')
    // The SPD rolls are solved at load (K32), so the resolver needs the probe.
    const resolved = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(resolved.report.spdSolved).toMatchObject({ reachable: true })
    const stats = kernel.basicStats(unit(0), resolved.build)
    expect(stats.SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
  })
})

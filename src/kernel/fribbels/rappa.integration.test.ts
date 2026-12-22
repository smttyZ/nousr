import { beforeAll, describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import type { Member, MemberSetup } from '../../battle/battle'
import type { EngineEvents, UnitId } from '../../engine/events'
import { loadEnemyProfile } from '../../enemy/profile'
import { NinjutsuInscriptionDazzlingEvilbreaker } from '../../equipment/ninjutsuInscriptionDazzlingEvilbreaker'
import { TaliaKingdomOfBanditry } from '../../equipment/taliaKingdomOfBanditry'
import { Rappa, rappaScalings, witheredLeafValue } from '../../kits/rappa'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageKernel, DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Rappa through the real kernel: Fribbels' multiples are the ones the kit prices per 100%, the buffs the kit injects instead of
 * Fribbels' Sealform switch give the same Break DMG as that switch, and a fight runs. The Talent's Break DMG has no engine hook
 * yet: the fight below supplies one here, written the way the battle deals its own Break DMG, to show what it would come to.
 */

const unit = (eidolon: number): KernelUnit => ({ characterId: '1317', lightConeId: '23033', eidolon, superimposition: 1 })
const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
let build: KernelBuild
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolveStandardBuild(loadStandardBuild('1317', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD }).build
})

const enemy = (broken: boolean): NonNullable<DamageRequest['enemy']> => ({
  count: 1,
  level: profile.level,
  maxToughness: profile.toughness,
  resistance: profile.res,
  elementalWeak: true,
  weaknessBroken: broken,
})

describe('Rappa and Fribbels', () => {
  it('the standard build loads and reaches 145 SPD', () => {
    const { report } = resolveStandardBuild(loadStandardBuild('1317', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(report.spd!.missedBy).toBeUndefined()
    expect(report.spd!.outOfCombat).toBeGreaterThanOrEqual(145)
  })

  it('Talia\'s second 16% + 20% follows the SPD threshold of 145 inside Fribbels', () => {
    const be = (relics: KernelBuild) =>
      kernel.actionDamage({ attacker: { ...unit(0), characterConditionals: { sealformActive: false } }, teammates: [], build: relics, enemy: enemy(false) }).stats
    const fast = be(build)
    const slow = be({ ...build, substatRolls: { ...('substatRolls' in build ? build.substatRolls : {}), SPD: 2 } } as KernelBuild)
    expect(fast.SPD).toBeGreaterThanOrEqual(145)
    expect(slow.SPD).toBeLessThan(145)
    expect(fast.BE - slow.BE).toBeCloseTo(0.2, 6)
  })

  it('Basic ATK and Skill multiples are the kit\'s', () => {
    for (const eidolon of [0, 6]) {
      const result = kernel.actionDamage({
        attacker: { ...unit(eidolon), characterConditionals: { sealformActive: false } },
        teammates: [],
        build,
        enemy: enemy(false),
      })
      expect(result.hits.BASIC![0]!.scaling).toBeCloseTo(rappaScalings(eidolon).basic, 9)
      expect(result.hits.SKILL![0]!.scaling).toBeCloseTo(rappaScalings(eidolon).skill, 9)
      expect(result.hits.BREAK![0]!.damage).toBeGreaterThan(0)
    }
  })

  it('the injected Break Effect and DEF ignore give the Break DMG of Fribbels\' own Sealform switch', () => {
    for (const eidolon of [0, 1, 5]) {
      const price = (attacker: DamageRequest['attacker'], injectedBuffs?: DamageRequest['injectedBuffs']) =>
        kernel.actionDamage({ attacker, teammates: [], build, enemy: enemy(true), ...(injectedBuffs && { injectedBuffs }) }).hits.BREAK![0]!.damage
      const off = { chargeStacks: 0, atkToBreakVulnerability: false, e1DefPen: false, e4SpdBuff: false }
      const theirs = price({ ...unit(eidolon), characterConditionals: { ...off, sealformActive: true, e1DefPen: eidolon >= 1 } })
      const ours = price({ ...unit(eidolon), characterConditionals: { ...off, sealformActive: false } }, [
        { stat: 'BREAK_EFFECT', value: rappaScalings(eidolon).ultBreakEffect, target: 'self', label: 'x' },
        ...(eidolon >= 1 ? [{ stat: 'DEF_PEN' as const, value: 0.15, target: 'self' as const, label: 'y' }] : []),
      ])
      expect(ours).toBeCloseTo(theirs, 4)
    }
  })

  it('Trace 3: Fribbels\' switch and its slider raise Break DMG by the kit\'s value at live ATK', () => {
    const run = (on: boolean) =>
      kernel.actionDamage({ attacker: { ...unit(0), characterConditionals: { sealformActive: false, atkToBreakVulnerability: on } }, teammates: [], build, enemy: enemy(true) })
    const [off, on] = [run(false), run(true)]
    expect(on.hits.BREAK![0]!.damage / off.hits.BREAK![0]!.damage).toBeCloseTo(1 + witheredLeafValue(on.stats.ATK), 6)
  })
})

function fight(eidolon: number, weaknesses: 'all' | ['Fire']) {
  const requests: DamageRequest[] = []
  const recording: DamageKernel = {
    actionDamage(request) {
      requests.push(structuredClone(request))
      return kernel.actionDamage(request)
    },
  }
  const rappa: MemberSetup = {
    key: 'rappa',
    kit: Rappa,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 146 },
    kernel: { unit: unit(eidolon), build },
    equipment: { lightCone: NinjutsuInscriptionDazzlingEvilbreaker, sets: [{ module: TaliaKingdomOfBanditry, pieces: 2 }] },
  }
  const battle = new Battle({
    members: [rappa],
    policy: [
      { unit: 'rappa', use: 'ultimate', when: [] },
      { unit: 'rappa', use: 'skill', when: [] },
      { unit: 'rappa', use: 'basic', when: [] },
    ],
    profile,
    enemyCount: 3,
    weaknesses,
    cycles: 5,
    start: { energy: 0.5, skillPoints: 3, techniques: true },
    kernel: recording,
  })
  const abilityDamage: number[] = []
  // The missing hook, as it would sit beside `dealSuperBreak`.
  const inner = battle as unknown as {
    member(key: string): Member
    kernelResult(m: Member, e: UnitId): ReturnType<DamageKernel['actionDamage']>
    recordDamage(m: Member, e: UnitId, ability: string, scaling: number, damage: number, share: number): void
  }
  Object.assign(battle, {
    dealBreakDamage: (key: string, target: UnitId, multiple: number) => {
      const attacker = inner.member(key)
      const damage = inner.kernelResult(attacker, target).hits.BREAK!.reduce((sum, h) => sum + h.damage, 0) * multiple
      inner.recordDamage(attacker, target, 'BREAK', 0, damage, 1)
      abilityDamage.push(damage)
      return damage
    },
  })
  const events: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => events.push(e))
  return { battle, events, requests, abilityDamage }
}

describe('Rappa in a fight', () => {
  it('runs five cycles at E0 and E6, with and without Imaginary weakness', () => {
    for (const eidolon of [0, 6]) {
      for (const weaknesses of ['all', ['Fire']] as const) {
        const t = fight(eidolon, weaknesses === 'all' ? 'all' : ['Fire'])
        const result = t.battle.run()
        expect(result.totalDamage).toBeGreaterThan(0)
        expect(result.actions.some((a) => a.action === 'enhanced_basic')).toBe(true)
        expect(t.events.some((e) => e.ability === 'SUPER_BREAK')).toBe(true)
      }
    }
  })

  it('every request keeps Fribbels\' Sealform switch off', () => {
    const t = fight(6, 'all')
    t.battle.run()
    expect(t.requests.filter((r) => r.attacker.characterConditionals?.sealformActive !== false)).toEqual([])
    expect(t.requests.some((r) => r.injectedBuffs?.some((b) => b.label === 'Sealform Break Effect'))).toBe(true)
  })

  it('an Enhanced Basic ATK outside any break deals the kernel\'s price per 100% times the text\'s multiples', () => {
    const t = fight(0, 'all')
    t.battle.party.setEnergy('rappa', 140)
    const me = t.battle.member('rappa').instance
    me.actions.ultimate!.use()
    me.actions.basic!.use('enemy2')
    const hits = t.events.filter((e) => e.ability === 'BASIC')
    const main = hits.filter((e) => e.enemy === 'enemy2').map((e) => e.damage)
    const side = hits.filter((e) => e.enemy === 'enemy1').map((e) => e.damage)
    expect(side[0]! / main[0]!).toBeCloseTo(0.5, 9)
    expect(main[2]! / main[0]!).toBeCloseTo(1, 9)
    expect(side[2]! / main[2]!).toBeCloseTo(1, 9)
    const request = t.requests.at(-1)!
    const price = kernel.actionDamage({ ...request, enemy: { ...request.enemy!, weaknessBroken: false } }).hits.BASIC![0]!
    expect(main[0]).toBeCloseTo(price.damage / price.scaling!, 4)
  })

  it('worked numbers: how much of a fight is the Talent\'s Break DMG', () => {
    const t = fight(0, 'all')
    const result = t.battle.run()
    const by = (ability: string) => t.events.filter((e) => e.ability === ability).reduce((sum, e) => sum + e.damage, 0)
    const missing = t.abilityDamage.reduce((a, b) => a + b, 0)
    // What a scenario would be short of without the hook: well over a third of the run.
    expect(missing / result.totalDamage).toBeGreaterThan(1 / 3)
    console.log(JSON.stringify({ total: result.totalDamage, talentAndTechniqueBreak: missing, BASIC: by('BASIC'), SKILL: by('SKILL'), BREAK: by('BREAK'), SUPER_BREAK: by('SUPER_BREAK') }))
  })
})

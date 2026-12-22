import { beforeAll, describe, expect, it } from 'vitest'
import { Sets } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { DuranDynastyOfRunningWolves } from '../../equipment/duranDynastyOfRunningWolves'
import { IVentureForthToHunt } from '../../equipment/iVentureForthToHunt'
import { TheWindSoaringValorous } from '../../equipment/windSoaringValorous'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import { Feixiao, feixiaoScalings } from '../../kits/feixiao'
import type { Kit } from '../../kits/kit'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, ConditionalValues, DamageKernel, DamageRequest, InjectedBuff, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Feixiao through the real kernel: every action's price is Fribbels' own number for the same state, the switches the kit sets
 * are live, the buffs for locked traces and levels are accepted, her light cone's and sets' conditionals are read, and her
 * standard build loads and reaches its SPD target.
 */

const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number): KernelUnit => ({ characterId: '1220', lightConeId: '23031', eidolon, superimposition: 1 })

let kernel: FribbelsKernel
let build: BenchmarkBuild
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolveStandardBuild(loadStandardBuild('1220', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD }).build
})

const allyKit: Kit = {
  characterId: '1308',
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
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function fight(eidolon: number, levels?: LevelView) {
  const requests: DamageRequest[] = []
  const recording: DamageKernel = {
    actionDamage(request) {
      requests.push(structuredClone(request))
      return kernel.actionDamage(request)
    },
  }
  const fx: MemberSetup = {
    key: 'fx',
    kit: Feixiao,
    eidolon,
    affinitiveEidolon: false,
    ...(levels && { levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 112 },
    kernel: { unit: unit(eidolon), build },
    equipment: {
      lightCone: IVentureForthToHunt,
      sets: [{ module: TheWindSoaringValorous, pieces: 4 }, { module: DuranDynastyOfRunningWolves, pieces: 2 }],
    },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build },
  }
  const battle = new Battle({
    members: [fx, ally],
    policy: [{ unit: 'fx', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: recording,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: false })
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  const me = battle.member('fx').instance
  const enemy = battle.primary
  const attackFromAlly = () => battle.member('ally').instance.actions.basic!.use()
  /** 6 Aureus: the 3 of Heavenpath and 6 ally attacks. */
  const fillAureus = () => {
    for (let i = 0; i < 6; i++) attackFromAlly()
  }
  const breakEnemy = () => battle.enemies.reduceToughness(enemy, battle.enemies.toughness(enemy))
  return { battle, requests, actions, me, enemy, attackFromAlly, fillAureus, breakEnemy }
}

/** Fribbels' answer for the last request priced for Feixiao. */
const lastOwn = (requests: DamageRequest[]) => requests.filter((r) => r.attacker.characterId === '1220').at(-1)!
const change = (r: DamageRequest, c: ConditionalValues): DamageRequest => ({
  ...r,
  attacker: { ...r.attacker, characterConditionals: { ...r.attacker.characterConditionals, ...c } },
})

describe('Feixiao through Fribbels', () => {
  it('her standard build loads and reaches its SPD target', () => {
    const { report } = resolveStandardBuild(loadStandardBuild('1220', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(report.spd?.missedBy).toBeUndefined()
    expect(build.body).toBe('CRIT Rate')
    expect([build.relicSet1, build.ornamentSet]).toEqual([Sets.TheWindSoaringValorous, Sets.DuranDynastyOfRunningWolves])
    expect(TheWindSoaringValorous.name).toBe(Sets.TheWindSoaringValorous)
    expect(DuranDynastyOfRunningWolves.name).toBe(Sets.DuranDynastyOfRunningWolves)
  })

  for (const eidolon of [0, 3, 5, 6]) {
    it(`E${eidolon}: the kit's multiples are Fribbels' and each action's price is its number`, () => {
      const t = fight(eidolon)
      const s = feixiaoScalings(eidolon)
      const answer = () => kernel.actionDamage(lastOwn(t.requests))
      t.me.actions.basic!.use()
      expect(answer().hits.BASIC![0]!.scaling).toBeCloseTo(s.basic, 9)
      expect(t.actions.at(-1)!.damage).toBeCloseTo(answer().damage.BASIC!, 4)
      const talent = s.talent + (eidolon >= 6 ? 1.4 : 0)
      const before = t.actions.length
      t.me.actions.skill!.use()
      // The Skill, then its own Follow-Up.
      const skillRequest = t.requests.findLast((r) => r.attacker.characterId === '1220' && r.attacker.characterConditionals?.talentDmgBuff === false)!
      expect(t.actions[before]!.damage).toBeCloseTo(kernel.actionDamage(skillRequest).damage.SKILL!, 4)
      expect(kernel.actionDamage(skillRequest).hits.SKILL![0]!.scaling).toBeCloseTo(s.skill, 9)
      expect(answer().hits.FUA![0]!.scaling).toBeCloseTo(talent, 9)
      expect(t.actions[before + 1]!.damage).toBeCloseTo(answer().damage.FUA!, 4)
    })

    it(`E${eidolon}: the Ultimate against a broken enemy is Fribbels' number (E1 per hit, not the average)`, () => {
      const t = fight(eidolon)
      const s = feixiaoScalings(eidolon)
      t.fillAureus()
      t.breakEnemy()
      t.me.actions.ultimate!.use()
      const request = lastOwn(t.requests)
      expect(request.attacker.characterConditionals).toMatchObject({ weaknessBrokenUlt: true, e1OriginalDmgBoost: false })
      const fribbels = kernel.actionDamage(request)
      const whole = 6 * (s.ultHit + s.ultBonus) + s.ultFinal
      expect(fribbels.hits.ULT![0]!.scaling).toBeCloseTo(whole, 9)
      // Hits 1 to 6 at x1.0 to x1.5, the last at x1.5.
      const boosted = eidolon >= 1 ? (s.ultHit + s.ultBonus) * (6 + 0.1 * (0 + 1 + 2 + 3 + 4 + 5)) + 1.5 * s.ultFinal : whole
      expect(t.actions.at(-1)!.damage).toBeCloseTo((fribbels.damage.ULT! / whole) * boosted, 3)
    })
  }

  it('the +100% Break Efficiency of the Ultimate is counted once: 30 toughness per hit', () => {
    const t = fight(0)
    t.fillAureus()
    expect(t.battle.combatStats('fx').breakEfficiency ?? 0).toBe(0)
    const before = t.battle.enemies.toughness(t.enemy)
    t.me.actions.ultimate!.use()
    expect(before - t.battle.enemies.toughness(t.enemy)).toBeCloseTo(Math.min(before, 180), 6)
  })

  it('every switch the kit sets changes Fribbels\' number', () => {
    const t = fight(6)
    t.me.actions.skill!.use()
    const request = lastOwn(t.requests)
    const of = (ability: 'FUA' | 'ULT', c: ConditionalValues = {}) => kernel.actionDamage(change(request, c)).damage[ability]!
    expect(of('FUA', { talentDmgBuff: false })).toBeLessThan(of('FUA'))
    expect(of('FUA', { skillAtkBuff: false })).toBeLessThan(of('FUA'))
    expect(of('FUA', { e6Buffs: false })).toBeLessThan(of('FUA'))
    expect(of('ULT', { weaknessBrokenUlt: true })).toBeGreaterThan(of('ULT', { weaknessBrokenUlt: false }))
    expect(of('ULT', { e1OriginalDmgBoost: true }) / of('ULT', { e1OriginalDmgBoost: false })).toBeCloseTo(1.3071, 6)
  })

  it('accepts the buffs for locked traces and lower levels, and they lower the number', () => {
    const table = loadLevelTable('1220', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    levels.abilities.talent = 6
    const low = fight(0, new LevelView(table, levels, 0))
    low.attackFromAlly()
    const request = lastOwn(low.requests)
    const sent = request.injectedBuffs as InjectedBuff[]
    expect(sent.map((b) => b.stat)).toEqual(['DMG_PERCENT', 'CRIT_DMG'])
    const fua = (buffs: InjectedBuff[]) => kernel.actionDamage({ ...request, injectedBuffs: buffs }).damage.FUA!
    expect(fua(sent.filter((b) => b.stat !== 'DMG_PERCENT'))).toBeGreaterThan(fua(sent))
    expect(fua(sent.filter((b) => b.stat !== 'CRIT_DMG'))).toBeGreaterThan(fua(sent))
  })

  it('reads the light cone and set conditionals', () => {
    const t = fight(0)
    t.attackFromAlly()
    const request = lastOwn(t.requests)
    const of = (r: DamageRequest, ability: 'FUA' | 'ULT') => kernel.actionDamage(r).damage[ability]!
    const flux = (n: number) => ({ ...request, attacker: { ...request.attacker, lightConeConditionals: { luminfluxUltStacks: n } } })
    expect(of(flux(1), 'ULT')).toBeGreaterThan(of(flux(0), 'ULT'))
    expect(of(flux(2), 'ULT')).toBeGreaterThan(of(flux(1), 'ULT'))
    const sets = (valorous: boolean, merit: number) => ({
      ...request,
      setConditionals: { 'The Wind-Soaring Valorous': valorous, 'Duran, Dynasty of Running Wolves': merit },
    })
    expect(of(sets(true, 0), 'ULT')).toBeGreaterThan(of(sets(false, 0), 'ULT'))
    expect(of(sets(false, 3), 'FUA')).toBeGreaterThan(of(sets(false, 0), 'FUA'))
  })
})

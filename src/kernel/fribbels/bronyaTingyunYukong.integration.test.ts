import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { generateContext } from '../../../vendor/hsr-optimizer/src/lib/optimization/context/calculateContext'
import { generateFullDefaultForm } from '../../../vendor/hsr-optimizer/src/lib/simulations/utils/benchmarkForm'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ButTheBattleIsntOver } from '../../equipment/butTheBattleIsntOver'
import { CarveTheMoonWeaveTheClouds } from '../../equipment/carveTheMoonWeaveTheClouds'
import { PastAndFuture } from '../../equipment/pastAndFuture'
import { Acheron } from '../../kits/acheron'
import { Bronya } from '../../kits/bronya'
import { Robin } from '../../kits/robin'
import { Tingyun } from '../../kits/tingyun'
import { Yukong } from '../../kits/yukong'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import { EXTRA_ABILITY } from '../types'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Bronya (1101), Tingyun (1202) and Yukong (1207) through the real kernel, each on its standard build and light cone:
 * what she gives Acheron is compared as "the request the battle sends" against "the same request without her at all, plus the
 * in-game text's numbers as injected buffs", which also shows the light cone counted once.
 */

const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
  last(characterId: string): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === characterId)
    if (!found) throw new Error(`no request for ${characterId}`)
    return found
  }
}

const SUPPORTS = {
  bronya: { id: '1101', kit: Bronya, lc: '23003', equipment: ButTheBattleIsntOver, baseSpd: 99 },
  tingyun: { id: '1202', kit: Tingyun, lc: '21032', equipment: CarveTheMoonWeaveTheClouds, baseSpd: 112 },
  yukong: { id: '1207', kit: Yukong, lc: '21025', equipment: PastAndFuture, baseSpd: 107 },
} as const
type Support = keyof typeof SUPPORTS

/** The support on her standard build, as a run resolves it: the SPD rolls solved and the sheet's SPD on the timeline. */
function support(name: Support, eidolon: number): MemberSetup & { build: KernelBuild } {
  const s = SUPPORTS[name]
  const unit: KernelUnit = { characterId: s.id, eidolon, lightConeId: s.lc, superimposition: 1 }
  const { build } = resolveStandardBuild(loadStandardBuild(s.id, 0), { spd: (b) => kernel.basicStats(unit, b).SPD })
  return {
    key: name,
    kit: s.kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: s.baseSpd, spdFlat: kernel.basicStats(unit, build).SPD - s.baseSpd },
    kernel: { unit, build },
    equipment: { lightCone: s.equipment, sets: [] },
    build,
  }
}

const acheronBuild: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 8, [Stats.CD]: 8 },
}
const acheronUnit: KernelUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }
const acheron = (): MemberSetup => ({
  key: 'acheron',
  kit: Acheron,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 101 },
  kernel: { unit: acheronUnit, build: acheronBuild },
})

function setup(name: Support, eidolon: number, options: { enemies?: number, techniques?: boolean, cycles?: number } = {}) {
  const spy = new Spy(kernel)
  const first = support(name, eidolon)
  const members = [first, acheron()]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 2,
    start: { energy: 0, skillPoints: 5, techniques: options.techniques ?? false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const instance = battle.member(name).instance
  if (options.techniques) {
    instance.onBattleStart!({ techniques: true })
  }
  const act = (kind: 'basic' | 'skill' | 'ultimate', target?: string) => {
    if (kind === 'ultimate') battle.party.setEnergy(name, 130)
    instance.actions[kind]!.use(target)
  }
  return { battle, spy, dealt, act, build: first.build, unit: first.kernel.unit }
}

/** Acheron's Basic ATK, on her turn or not; the request it sent and what it dealt. */
function acheronBasic(s: ReturnType<typeof setup>, turnStart = true) {
  if (turnStart) s.battle.timeline.bus.emit('turnStart', { unit: 'acheron', serial: 9000, av: 0 } as never)
  s.spy.calls.length = 0
  const before = s.dealt.length
  s.battle.member('acheron').instance.actions.basic!.use()
  const request = s.spy.last('1308')
  const mine = s.dealt.slice(before).filter((d) => d.attacker === 'acheron' && d.ability === 'BASIC')
  return { request, damage: mine.reduce((t, d) => t + d.damage, 0) }
}

const inject = (stat: InjectedBuff['stat'], value: number): InjectedBuff => ({ stat, value, target: 'team', label: 'text' })
const without = (request: DamageRequest, characterId: string, buffs: InjectedBuff[]): DamageRequest => {
  const { injectedBuffs: _dropped, extraHits: _extra, ...rest } = request
  return { ...rest, teammates: request.teammates.filter((t) => t.characterId !== characterId), injectedBuffs: buffs }
}
const price = (request: DamageRequest) => kernel.actionDamage(request).damage.BASIC!
const closeTo = (actual: number, expected: number) => expect(actual / expected).toBeCloseTo(1, 9)

describe('standard builds', () => {
  it('load, resolve with an SPD probe, reach 133.34 SPD, and Bronya clears Broken Keel', () => {
    for (const name of ['bronya', 'tingyun', 'yukong'] as const) {
      const s = SUPPORTS[name]
      const unit: KernelUnit = { characterId: s.id, eidolon: 0, lightConeId: s.lc, superimposition: 1 }
      const { report, build } = resolveStandardBuild(loadStandardBuild(s.id, 0), { spd: (b) => kernel.basicStats(unit, b).SPD })
      expect(report.spd!.outOfCombat, name).toBeGreaterThanOrEqual(133.34)
      expect(report.spd!.missedBy, name).toBeUndefined()
      const stats = kernel.basicStats(unit, build)
      console.log(`${name}: SPD ${stats.SPD} CR ${stats.CR} CD ${stats.CD} ATK ${stats.ATK} RES ${stats.RES} ERR ${stats.ERR}`)
      if (name === 'bronya') expect(stats.RES).toBeGreaterThanOrEqual(0.3)
    }
  })
})

describe('their own hits are Fribbels\' numbers, on 1, 3 and 5 enemies', () => {
  for (const name of ['bronya', 'tingyun', 'yukong'] as const) {
    it(`${name}: a battle with techniques runs, and every price is finite`, () => {
      for (const enemies of [1, 3, 5]) {
        const s = setup(name, 6, { enemies, techniques: true, cycles: 3 })
        const me = name
        s.battle.member(me).instance.actions.skill!.use('acheron')
        s.act('ultimate', 'acheron')
        s.battle.run()
        expect(s.dealt.length, `${name} x${enemies}`).toBeGreaterThan(0)
        for (const d of s.dealt) expect(Number.isFinite(d.damage), `${name} x${enemies}`).toBe(true)
      }
    })
  }

  it('Bronya\'s Basic ATK: kernel BASIC, CRIT Rate 100%', () => {
    for (const eidolon of [0, 5]) {
      for (const enemies of [1, 3, 5]) {
        const s = setup('bronya', eidolon, { enemies })
        s.spy.calls.length = 0
        s.act('basic')
        const request = s.spy.last('1101')
        const live = kernel.actionDamage(request)
        // The trace's CRIT Rate is on the Basic ATK only, so it does not show in the stats: more of it changes nothing.
        const more = kernel.actionDamage({ ...request, injectedBuffs: [...(request.injectedBuffs ?? []), { stat: 'CRIT_RATE', value: 0.5, target: 'self', abilityKind: 'BASIC' }] })
        expect(more.damage.BASIC).toBeCloseTo(live.damage.BASIC!, 6)
        const dealt = s.dealt.filter((d) => d.ability === 'BASIC').reduce((t, d) => t + d.damage, 0)
        expect(dealt).toBeCloseTo(live.damage.BASIC!, 6)
        expect(live.hits.BASIC![0]!.scaling).toBeCloseTo(eidolon >= 5 ? 1.1 : 1, 12)
      }
    }
  })

  it('Yukong\'s Ultimate with stacks: the text\'s CRIT Rate and CRIT DMG at E0, E3 and E5 (Fribbels\' E3 step taken back)', () => {
    for (const [eidolon, cr, cd, scaling] of [[0, 0.28, 0.65, 3.8], [3, 0.28, 0.65, 3.8], [5, 0.294, 0.702, 4.104]] as const) {
      const s = setup('yukong', eidolon)
      const plain = s.battle.combatStats('yukong')
      s.act('skill')
      s.spy.calls.length = 0
      s.act('ultimate')
      const request = s.spy.last('1207')
      const live = kernel.actionDamage(request)
      expect(live.stats.CR - plain.CR, `E${eidolon}`).toBeCloseTo(cr, 6)
      expect(live.stats.CD - plain.CD, `E${eidolon}`).toBeCloseTo(cd, 6)
      expect(live.hits.ULT![0]!.scaling).toBeCloseTo(scaling, 9)
    }
  })
})

describe('what they give Acheron is the text\'s, light cone counted once', () => {
  it('Bronya: Skill, Ultimate from her live CRIT DMG, B3, technique and But the Battle Isn\'t Over, E0 and E6', () => {
    for (const [eidolon, skill, atk, share, flat] of [[0, 0.66, 0.55, 0.16, 0.2], [6, 0.726, 0.594, 0.168, 0.216]] as const) {
      const s = setup('bronya', eidolon, { techniques: true })
      const cd = s.battle.combatStats('bronya').CD
      s.act('skill', 'acheron')
      s.act('ultimate')
      const { request, damage } = acheronBasic(s)
      const live = price(request)
      expect(damage).toBeCloseTo(live, 6)
      const text = price(without(request, '1101', [
        inject('DMG_PERCENT', skill + 0.1 + 0.3),
        inject('ATK_PERCENT', atk + 0.15),
        inject('CRIT_DMG', share * cd + flat),
      ]))
      closeTo(live, text)
    }
  })

  it('Tingyun: Benediction as flat ATK from Acheron\'s base ATK, the Ultimate, Carve the Moon thirds', () => {
    const baseAtk = generateContext(generateFullDefaultForm('1308' as never, '23024' as never, 0, 1, false, 0)).baseATK
    for (const [eidolon, atkShare, atkCap, ultDmg] of [[0, 0.5, 0.25, 0.5], [5, 0.55, 0.27, 0.56]] as const) {
      const s = setup('tingyun', eidolon)
      const mine = s.battle.combatStats('tingyun').ATK
      s.act('skill', 'acheron')
      s.act('ultimate', 'acheron')
      const { request, damage } = acheronBasic(s, false)
      const live = price(request)
      expect(damage).toBeCloseTo(live, 6)
      const flat = Math.min(atkShare * baseAtk, atkCap * mine)
      console.log(`Benediction E${eidolon}: base ATK ${baseAtk}, Tingyun ATK ${mine}, flat ${flat} (cap ${atkCap * mine})`)
      const text = price(without(request, '1202', [
        inject('ATK', flat),
        inject('DMG_PERCENT', ultDmg),
        inject('ATK_PERCENT', 0.1 / 3),
        inject('CRIT_DMG', 0.12 / 3),
      ]))
      closeTo(live, text)
    }
  })

  it('Tingyun: the Additional DMG hits are 40% (Benediction) and 60% (her attack) of the holder\'s, E4 on the Skill\'s only', () => {
    for (const [eidolon, own, talent] of [[0, 0.4, 0.6], [4, 0.6, 0.6], [5, 0.64, 0.66]] as const) {
      for (const enemies of [1, 3, 5]) {
        const s = setup('tingyun', eidolon, { enemies })
        s.act('skill', 'acheron')
        const extras = (run: () => void) => {
          const before = s.dealt.length
          run()
          const unit = kernel.actionDamage(s.spy.last('1308')).hits[EXTRA_ABILITY]![0]!.damage
          return s.dealt.slice(before).filter((d) => d.attacker === 'acheron' && d.ability === EXTRA_ABILITY).reduce((t, d) => t + d.damage, 0) / unit
        }
        expect(extras(() => s.battle.member('acheron').instance.actions.basic!.use()), `E${eidolon} x${enemies} own`).toBeCloseTo(own, 6)
        expect(extras(() => s.act('basic')), `E${eidolon} x${enemies} talent`).toBeCloseTo(talent, 6)
      }
    }
  })

  it('Tingyun herself holding Benediction: the flat ATK is added once', () => {
    const s = setup('tingyun', 0)
    const before = s.battle.combatStats('tingyun').ATK
    const base = generateContext(generateFullDefaultForm('1202' as never, '21032' as never, 0, 1, false, 0)).baseATK
    s.act('skill', 'tingyun')
    expect(s.battle.combatStats('tingyun').ATK - before).toBeCloseTo(Math.min(0.5 * base, 0.25 * before), 4)
  })

  it('Yukong: Roaring Bowstrings ATK, the Ultimate\'s CRIT and Past and Future, E0, E3 and E5', () => {
    for (const [eidolon, atk, cr, cd] of [[0, 0.8, 0.28, 0.65], [3, 0.88, 0.28, 0.65], [5, 0.88, 0.294, 0.702]] as const) {
      const s = setup('yukong', eidolon)
      s.act('skill')
      s.act('ultimate')
      const { request, damage } = acheronBasic(s)
      const live = price(request)
      expect(damage).toBeCloseTo(live, 6)
      const text = price(without(request, '1207', [
        inject('ATK_PERCENT', atk),
        inject('CRIT_RATE', cr),
        inject('CRIT_DMG', cd),
        inject('DMG_PERCENT', 0.16),
      ]))
      closeTo(live, text)
    }
  })

  it('Tingyun on Robin in Concerto, whose ATK turns into more ATK: the base ATK measure is not inflated', () => {
    const base = generateContext(generateFullDefaultForm('1309' as never, '23026' as never, 0, 1, false, 0)).baseATK
    const unit: KernelUnit = { characterId: '1309', lightConeId: '23026', eidolon: 0, superimposition: 1 }
    const robin: MemberSetup = {
      key: 'robin',
      kit: Robin,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 102 },
      kernel: { unit, build: acheronBuild },
    }
    const spy = new Spy(kernel)
    const members = [support('tingyun', 0), robin]
    const battle = new Battle({
      members,
      policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 2,
      start: { energy: 0, skillPoints: 5, techniques: false },
      kernel: spy,
    })
    const sheet = battle.combatStats('robin').ATK
    battle.party.setEnergy('robin', 160)
    battle.member('robin').instance.actions.ultimate!.use()
    const before = battle.combatStats('robin').ATK
    expect(before, 'Concerto is on: her ATK is well above her sheet').toBeGreaterThan(sheet * 1.15)
    const mine = battle.combatStats('tingyun').ATK
    battle.member('tingyun').instance.actions.skill!.use('robin')
    const sent = battle.member('tingyun').instance.teammateState!(battle.member('robin'), battle.primary).characterConditionals!
    expect(sent.teammateAtkBuffValue).toBeCloseTo(Math.min(0.5, (0.25 * mine) / base), 4)
  })

  it('with nothing up, a support adds only her trace aura (and Carve the Moon\'s thirds)', () => {
    for (const [name, buffs] of [
      ['bronya', [inject('DMG_PERCENT', 0.1)]],
      ['tingyun', [inject('ATK_PERCENT', 0.1 / 3), inject('CRIT_DMG', 0.12 / 3)]],
      ['yukong', []],
    ] as const) {
      const s = setup(name, 0)
      const { request } = acheronBasic(s, false)
      closeTo(price(request), price(without(request, SUPPORTS[name].id, [...buffs])))
    }
  })
})

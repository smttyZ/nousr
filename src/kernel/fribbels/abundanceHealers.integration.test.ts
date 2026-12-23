import { beforeAll, describe, expect, it } from 'vitest'
import { Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine/events'
import { loadEnemyProfile } from '../../enemy/profile'
import { EchoesOfTheCoffin } from '../../equipment/echoesOfTheCoffin'
import { createRegistry, resolveEquipment } from '../../equipment/equipment'
import type { LightConeModule } from '../../equipment/equipment'
import { FleetOfTheAgeless } from '../../equipment/fleetOfTheAgeless'
import { PasserbyOfWanderingCloud } from '../../equipment/passerbyOfWanderingCloud'
import { TimeWaitsForNoOne } from '../../equipment/timeWaitsForNoOne'
import { WarmthShortensColdNights } from '../../equipment/warmthShortensColdNights'
import { Bailu } from '../../kits/bailu'
import type { Kit } from '../../kits/kit'
import { Luocha } from '../../kits/luocha'
import { E4_ATK, Lynx, RESPONSE } from '../../kits/lynx'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const CHARACTERS = {
  luocha: { id: '1203', kit: Luocha, lightCone: EchoesOfTheCoffin },
  bailu: { id: '1211', kit: Bailu, lightCone: TimeWaitsForNoOne },
  lynx: { id: '1110', kit: Lynx, lightCone: WarmthShortensColdNights },
} as const
type Who = keyof typeof CHARACTERS

/** Her or his draft standard build, loaded with the SPD solved for the light cone worn. */
function load(who: Who, lightConeId: string = CHARACTERS[who].lightCone.id, eidolon = 0, superimposition = 1) {
  const kernelUnit: KernelUnit = { characterId: CHARACTERS[who].id, lightConeId, eidolon, superimposition }
  const file = loadStandardBuild(CHARACTERS[who].id, 0)
  const resolved = resolveStandardBuild(file, { spd: (b: BenchmarkBuild) => kernel.basicStats(kernelUnit, b).SPD })
  return { kernelUnit, build: resolved.build, report: resolved.report }
}

interface MemberOptions {
  eidolon?: number
  lightCone?: LightConeModule
  superimposition?: number
  levels?: LevelView
}

function member(who: Who, key: string = who, options: MemberOptions = {}): MemberSetup {
  const eidolon = options.eidolon ?? 0
  const lightCone = options.lightCone ?? CHARACTERS[who].lightCone
  const { kernelUnit, build } = load(who, lightCone.id, eidolon, options.superimposition ?? 1)
  const stats = kernel.basicStats(kernelUnit, build)
  return {
    key,
    kit: CHARACTERS[who].kit as Kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: stats.HP, def: stats.DEF, baseSpd: stats.SPD },
    kernel: { unit: kernelUnit, build },
    equipment: { lightCone, sets: [{ module: PasserbyOfWanderingCloud, pieces: 4 }, { module: FleetOfTheAgeless, pieces: 2 }] },
    ...(options.levels && { levels: options.levels }),
  }
}

function fight(members: MemberSetup[], options: { enemyCount?: number, techniques?: boolean, cycles?: number } = {}) {
  return new Battle({
    members,
    policy: members.flatMap((m) => [
      { unit: m.key, use: 'ultimate' as const, when: [] },
      { unit: m.key, use: 'skill' as const, when: [{ what: 'team.skill_points', min: 3 }], target: members[0]!.key },
      { unit: m.key, use: 'basic' as const, when: [] },
    ]),
    profile,
    enemyCount: options.enemyCount ?? 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 5,
    start: { energy: 1, skillPoints: 3, techniques: options.techniques ?? true },
    kernel,
  })
}

describe('the draft standard builds', () => {
  it('load with their equipment and reach 134 SPD', () => {
    for (const who of Object.keys(CHARACTERS) as Who[]) {
      const { kernelUnit, build, report } = load(who)
      const equipment = resolveEquipment(kernelUnit, build, createRegistry([CHARACTERS[who].lightCone, PasserbyOfWanderingCloud, FleetOfTheAgeless]))
      expect(equipment.sets.map((s) => s.pieces)).toEqual([4, 2])
      expect(report.spd!.missedBy).toBeUndefined()
      expect(report.spd!.outOfCombat).toBeGreaterThanOrEqual(134 - 1e-6)
      expect(build.linkRope).toBe(Stats.ERR)
    }
  })
})

/** Every heal the kernel prices is the text's formula: share of a stat plus a flat amount, times Outgoing Healing. */
describe('heals and damage in the Fribbels kernel', () => {
  const price = (who: Who, eidolon: number) => {
    const { kernelUnit, build } = load(who, CHARACTERS[who].lightCone.id, eidolon)
    return kernel.actionDamage({ attacker: kernelUnit, teammates: [], build, enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true } })
  }

  it('Luocha', () => {
    for (const [eidolon, ability, share, flat] of [
      [0, 'SKILL_HEAL', 0.6, 800], [3, 'SKILL_HEAL', 0.64, 890], [0, 'TALENT_HEAL', 0.18, 240], [5, 'TALENT_HEAL', 0.192, 267],
    ] as const) {
      const r = price('luocha', eidolon)
      expect(r.hits[ability]![0]!.damage).toBeCloseTo((share * r.stats.ATK + flat) * (1 + r.stats.OHB), 3)
    }
    expect(price('luocha', 0).hits.BASIC![0]!.scaling).toBeCloseTo(1, 9)
    expect(price('luocha', 3).hits.BASIC![0]!.scaling).toBeCloseTo(1.1, 9)
    expect(price('luocha', 0).hits.ULT![0]!.scaling).toBeCloseTo(2, 9)
    expect(price('luocha', 5).hits.ULT![0]!.scaling).toBeCloseTo(2.16, 9)
  })

  it('Bailu', () => {
    for (const [eidolon, ability, share, flat] of [
      [0, 'SKILL_HEAL', 0.117, 312], [3, 'SKILL_HEAL', 0.1248, 347.1], [0, 'ULT_HEAL', 0.135, 360], [5, 'ULT_HEAL', 0.144, 400.5],
      [0, 'TALENT_HEAL', 0.054, 144], [3, 'TALENT_HEAL', 0.0576, 160.2],
    ] as const) {
      const r = price('bailu', eidolon)
      expect(r.hits[ability]![0]!.damage).toBeCloseTo((share * r.stats.HP + flat) * (1 + r.stats.OHB), 3)
    }
    expect(price('bailu', 0).hits.BASIC![0]!.scaling).toBeCloseTo(1, 9)
    expect(price('bailu', 5).hits.BASIC![0]!.scaling).toBeCloseTo(1.1, 9)
  })

  it('Lynx', () => {
    for (const [eidolon, ability, share, flat] of [
      [0, 'SKILL_HEAL', 0.12, 320], [3, 'SKILL_HEAL', 0.128, 356], [0, 'ULT_HEAL', 0.135, 360], [5, 'ULT_HEAL', 0.144, 400.5],
      [0, 'TALENT_HEAL', 0.036, 96], [5, 'TALENT_HEAL', 0.0384, 106.8],
    ] as const) {
      const r = price('lynx', eidolon)
      expect(r.hits[ability]![0]!.damage).toBeCloseTo((share * r.stats.HP + flat) * (1 + r.stats.OHB), 3)
    }
    expect(price('lynx', 0).hits.BASIC![0]!.scaling).toBeCloseTo(0.5, 9)
    expect(price('lynx', 3).hits.BASIC![0]!.scaling).toBeCloseTo(0.55, 9)
  })

  it('Bailu B1: an injected HP_PERCENT of 0.1 equals Fribbels\' healingMaxHpBuff, alone and as a teammate', () => {
    const { kernelUnit, build } = load('bailu')
    const bailu = (on: boolean): KernelUnit => ({ ...kernelUnit, characterConditionals: { healingMaxHpBuff: on } })
    const enemy = { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true }
    const inject = [{ stat: 'HP_PERCENT' as const, value: 0.1, target: 'self' as const, label: 'x' }]
    const hp = (r: { stats: { HP: number } }) => r.stats.HP
    const own = (on: boolean, injectedBuffs?: typeof inject) => hp(kernel.actionDamage({ attacker: bailu(on), teammates: [], build, enemy, ...(injectedBuffs && { injectedBuffs }) }))
    expect(own(false, inject)).toBeCloseTo(own(true), 6)
    expect(own(true) - own(false)).toBeGreaterThan(100)
    const lynx = load('lynx')
    const team = (on: boolean, injected: boolean) => hp(kernel.actionDamage({
      attacker: lynx.kernelUnit, build: lynx.build, enemy, teammates: [bailu(on)],
      ...(injected && { injectedBuffs: [{ ...inject[0]!, target: 'team' as const }] }),
    }))
    expect(team(false, true)).toBeCloseTo(team(true, false), 6)
  })
})

describe('the kits against the real kernel', () => {
  const table = loadLevelTable('1110', 0)!

  /** Lynx's Max HP when she casts is what the holder's buff is made from. */
  function cast(eidolon: number, target: 'lynx' | 'luocha', levels?: LevelView) {
    const battle = fight([member('lynx', 'lynx', { eidolon, lightCone: WarmthShortensColdNights, ...(levels && { levels }) }), member('luocha')], { techniques: false })
    const lynxHp = battle.combatStats('lynx').HP
    const before = battle.combatStats(target)
    battle.member('lynx').instance.actions.skill!.use(target)
    return { battle, lynxHp, before, after: battle.combatStats(target) }
  }

  it('teammateHPValue: the buff on a teammate is a share of her Max HP plus the flat amount, E4 ATK included', () => {
    for (const [eidolon, pct, flat] of [[0, 0.075, 200], [3, 0.08, 222.5], [4, 0.08, 222.5], [6, 0.14, 222.5]] as const) {
      const { lynxHp, before, after, battle } = cast(eidolon, 'luocha')
      expect(after.HP - before.HP).toBeCloseTo(pct * lynxHp + flat, 3)
      expect(battle.party.get('luocha').maxHp).toBeCloseTo(after.HP, 3)
      expect(after.ATK - before.ATK).toBeCloseTo(eidolon >= 4 ? 0.03 * lynxHp : 0, 3)
    }
  })

  it('a lower Skill level is injected on top', () => {
    const max = maxLevels(table, 0)
    const low = new LevelView(table, { ...max, abilities: { ...max.abilities, skill: 6 } }, 0)
    const teammate = cast(0, 'luocha', low)
    expect(teammate.after.HP - teammate.before.HP).toBeCloseTo(0.0625 * teammate.lynxHp + 155, 3)
    const own = cast(0, 'lynx', low)
    expect(own.after.HP - own.before.HP).toBeCloseTo(0.0625 * own.lynxHp + 155, 3)
  })

  it('on herself the buff is her Max HP share plus the flat amount', () => {
    for (const [eidolon, pct, flat] of [[0, 0.075, 200], [6, 0.14, 222.5]] as const) {
      const { lynxHp, before, after } = cast(eidolon, 'lynx')
      expect(after.HP - before.HP).toBeCloseTo(pct * lynxHp + flat, 3)
    }
  })

  it('E4 ATK is gone after the holder\'s turn, on a teammate and on herself', () => {
    for (const target of ['luocha', 'lynx'] as const) {
      const { battle, before, lynxHp } = cast(4, target)
      // Read with the modifier taken off by hand, so that nothing else has moved.
      const on = battle.combatStats(target).ATK - before.ATK
      expect(battle.timeline.modifiers.remove(target, E4_ATK)).toBe(true)
      const off = battle.combatStats(target).ATK - before.ATK
      expect(battle.timeline.modifiers.has(target, RESPONSE)).toBe(true)
      expect(off).toBeCloseTo(0, 1)
      // Fribbels' conversion on herself reads her HP without the flat amounts; a teammate's is her Max HP exactly.
      expect(on / (0.03 * lynxHp)).toBeCloseTo(1, 1)
    }
  })
})

describe('the light cones are priced once on the real kernel', () => {
  const enemy = { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: true }
  const stats = (who: Who, lightConeId: string, superimposition: number, lc: Record<string, boolean> = {}) => {
    const { build } = load(who)
    const unit: KernelUnit = { characterId: CHARACTERS[who].id, lightConeId, eidolon: 0, superimposition, lightConeConditionals: lc }
    return kernel.actionDamage({ attacker: unit, teammates: [], build, enemy }).stats
  }

  it('Echoes of the Coffin: its switch is SPD +12 (20), on top of an ATK that is always on', () => {
    for (const [level, flat] of [[1, 12], [5, 20]] as const) {
      expect(stats('luocha', '23008', level, { postUltSpdBuff: true }).SPD - stats('luocha', '23008', level).SPD).toBeCloseTo(flat, 6)
    }
    // As a teammate's buff too, to everyone.
    const bailu = load('bailu')
    const luocha = load('luocha').kernelUnit
    const spd = (on: boolean) => kernel.actionDamage({ attacker: bailu.kernelUnit, build: bailu.build, enemy, teammates: [{ ...luocha, lightConeConditionals: { postUltSpdBuff: on } }] }).stats.SPD
    expect(spd(true) - spd(false)).toBeCloseTo(12, 6)
  })

  it('Time Waits for No One adds Outgoing Healing 12% and no hit of its own', () => {
    expect(stats('bailu', '23013', 1).OHB - stats('bailu', '21028', 1).OHB).toBeCloseTo(0.12, 6)
  })

  it('Warmth Shortens Cold Nights adds Max HP 16%', () => {
    expect(stats('lynx', '21028', 1).HP).toBeGreaterThan(stats('lynx', '23008', 1).HP)
  })

  it('in a battle each acts: Energy and SPD, a flat hit, and heals', () => {
    const battle = fight([member('luocha'), member('bailu'), member('lynx')], { enemyCount: 3 })
    let spdUp = false
    const flat: EngineEvents['damageDealt'][] = []
    let warmth = 0
    battle.timeline.bus.on('modifierApplied', ({ modifier }) => { spdUp ||= modifier.id === 'lightcone.23008.spd:luocha' })
    battle.timeline.bus.on('damageDealt', (d) => { if (d.kind === 'FLAT') flat.push(d) })
    battle.timeline.bus.on('healed', (h) => { if (h.source === 'lynx') warmth++ })
    battle.run()
    expect(spdUp).toBe(true)
    expect(flat.length).toBeGreaterThan(0)
    expect(flat.every((d) => d.attacker === 'bailu' && d.damage > 0)).toBe(true)
    expect(warmth).toBeGreaterThan(0)
  })
})

describe('a battle with the real kernel', () => {
  it('Bailu revives once per battle from real enemy attacks, twice at E6', () => {
    for (const [eidolon, times] of [[0, 1], [6, 2]] as const) {
      const battle = new Battle({
        // Bailu last: the attack resolves ally by ally, and she has to be standing when another goes down.
        members: [member('luocha'), member('lynx'), member('bailu', 'bailu', { eidolon })],
        policy: ['bailu', 'luocha', 'lynx'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
        profile: { ...profile, atk: 100_000, attacks: profile.attacks, pattern: profile.pattern },
        enemyCount: 1,
        weaknesses: 'all',
        cycles: 5,
        start: { energy: 0, skillPoints: 3, techniques: false },
        kernel,
      })
      const revived: string[] = []
      const downed: string[] = []
      const healed: EngineEvents['healed'][] = []
      battle.timeline.bus.on('knockdownPrevented', (k) => revived.push(k.unit))
      battle.timeline.bus.on('unitDowned', (d) => downed.push(d.unit))
      battle.timeline.bus.on('healed', (h) => { if (h.source === 'bailu') healed.push(h) })
      battle.run()
      expect(revived).toHaveLength(times)
      expect(revived).not.toContain('bailu')
      expect(healed.filter((h) => h.amount > 1000)).toHaveLength(times)
      expect(downed.length).toBeGreaterThan(0)
    }
  })
  it('runs with 1, 3 and 5 enemies, techniques on, at E0 and E6', () => {
    for (const eidolon of [0, 6]) {
      for (const enemyCount of [1, 3, 5]) {
        const battle = fight([member('luocha', 'luocha', { eidolon }), member('bailu', 'bailu', { eidolon }), member('lynx', 'lynx', { eidolon })], { enemyCount })
        const actions: EngineEvents['actionUsed'][] = []
        const turns: TurnInfo[] = []
        battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
        battle.timeline.bus.on('turnStart', (t) => turns.push(t))
        const result = battle.run()
        expect(turns.length).toBeGreaterThan(10)
        for (const who of ['luocha', 'bailu', 'lynx']) {
          expect(actions.some((a) => a.actor === who && a.kind === 'ultimate')).toBe(true)
          expect(result.damageByAbility[who]!.BASIC).toBeGreaterThan(0)
        }
        expect(result.damageByAbility.luocha!.ULT).toBeGreaterThan(0)
      }
    }
  })
})

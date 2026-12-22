import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import type { Element } from '../scenario/types'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import { SUPER_BREAK_ABILITY } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { CombatStats, DamageKernel, DamageRequest } from '../kernel/types'
import { countdownId, FIRE_WEAKNESS, Firefly, fireflyScalings } from './firefly'

const generic = loadEnemyProfile('generic-moc')
/** Toughness no test attack can break, so that breaks happen only where a test wants them. */
const tough = { ...generic, toughness: 100_000 }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const MAX_HP = 1_000_000
const me = 'firefly'

const levelView = (change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1310', 1)!
  const levels = maxLevels(table, 0)
  change(levels)
  return new LevelView(table, levels, 0)
}

interface Fake {
  stats: CombatStats
  requests: DamageRequest[]
}

/** 1,000 damage per 100% ATK for every hit; the stats are whatever the test sets. */
function makeKernel(fake: Fake): DamageKernel {
  return {
    actionDamage(request) {
      fake.requests.push(request)
      const flat = [{ damage: 1000, scaling: 1 }]
      return fakeResult(
        { BASIC: flat, SKILL: flat, BREAK: [{ damage: 500 }], ...(request.superBreak && { [SUPER_BREAK_ABILITY]: [{ damage: 100 }] }) },
        { ...fake.stats },
      )
    },
  }
}

interface Options {
  eidolon?: number
  enemies?: number
  profile?: typeof generic
  weaknesses?: 'all' | Element[]
  energy?: number
  member?: Partial<MemberSetup>
  cycles?: number
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const fake: Fake = { stats: { ...ZERO_STATS, BE: 1, HP: MAX_HP }, requests: [] }
  const member: MemberSetup = {
    key: me,
    kit: Firefly,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: MAX_HP, def: 1000, baseSpd: 104 },
    kernel: { unit: { characterId: '1310b1', lightConeId: '23025', eidolon, superimposition: 1 }, build: noBuild },
    ...options.member,
  }
  const setupArg: BattleSetup = {
    members: [member],
    policy: [{ unit: me, use: 'basic', when: [] }],
    profile: options.profile ?? tough,
    enemyCount: options.enemies ?? 1,
    weaknesses: options.weaknesses ?? 'all',
    cycles: options.cycles ?? 1,
    start: { energy: options.energy ?? 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(fake),
  }
  const battle = new Battle(setupArg)
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const instance = battle.member(me).instance
  const use = (name: 'basic' | 'skill' | 'ultimate') => instance.actions[name]!.use()
  const can = (name: 'basic' | 'skill' | 'ultimate') => instance.actions[name]!.canUse()
  const q = (name: string) => instance.quantities![name]!()
  const state = () => battle.party.get(me)
  /** The Ultimate, from a full bar. */
  const combust = () => {
    battle.party.setEnergy(me, 240)
    use('ultimate')
  }
  /** Damage of the given ability to each enemy since `from`. */
  const damageBy = (ability: string, from = 0) => {
    const by: Record<string, number> = {}
    for (const d of dealt.slice(from)) if (d.ability === ability) by[d.enemy] = (by[d.enemy] ?? 0) + d.damage
    return by
  }
  const turnStart = (extra: boolean) => battle.timeline.bus.emit('turnStart', { unit: me, serial: 999, index: 1, at: 0, cycle: 1, ...(extra && { extra: true as const }) })
  return { battle, fake, instance, dealt, use, can, q, state, combust, damageBy, turnStart }
}

type T = ReturnType<typeof setup>
const conditionals = (t: T) => t.instance.attackerState('enemy1').characterConditionals!
const injected = (t: T) => t.instance.attackerState('enemy1').injectedBuffs ?? []
const extraTurns = (t: T) => t.battle.timeline.pendingExtraTurns().filter((id) => id === me).length

describe('fireflyScalings', () => {
  it('E0 is the text\'s Lv6 / Lv10 values; E3 raises Skill and Basic ATK, E5 Ultimate and Talent', () => {
    const e0 = { basic: 1, enhancedBasic: 2, skill: 2, skillEnergy: 0.6, enhancedMain: 2, enhancedAdjacent: 1, spd: 60, damageReduction: 0.4 }
    expect(fireflyScalings(0)).toEqual(e0)
    expect(fireflyScalings(2)).toEqual(e0)
    const e3 = { ...e0, basic: 1.1, enhancedBasic: 2.2, skill: 2.2, skillEnergy: 0.62, enhancedMain: 2.2, enhancedAdjacent: 1.1 }
    expect(fireflyScalings(3)).toEqual(e3)
    expect(fireflyScalings(4)).toEqual(e3)
    expect(fireflyScalings(5)).toEqual({ ...e3, spd: 66, damageReduction: 0.44 })
    expect(fireflyScalings(6)).toEqual(fireflyScalings(5))
  })
})

describe('Firefly outside Complete Combustion', () => {
  it('Basic ATK: +1 SP, +20 energy, 100% ATK (110% at E3), toughness 30', () => {
    for (const [eidolon, damage] of [[0, 1000], [3, 1100]] as const) {
      const t = setup({ eidolon })
      t.use('basic')
      expect(t.battle.skillPoints).toBe(4)
      expect(t.state().energy).toBeCloseTo(20, 9)
      expect(t.damageBy('BASIC').enemy1).toBeCloseTo(damage, 6)
      expect(t.battle.enemies.maxToughness('enemy1') - t.battle.enemies.toughness('enemy1')).toBeCloseTo(30, 9)
    }
  })

  it('Skill: -1 SP, 40% Max HP, a fixed 60% (62%) of Max Energy, 200% (220%) ATK, toughness 60, then advances 25%', () => {
    for (const [eidolon, energy, damage] of [[0, 144, 2000], [3, 148.8, 2200]] as const) {
      const t = setup({ eidolon })
      let advanced = 0
      t.battle.timeline.bus.on('gaugeChanged', (g) => {
        if (g.unit === me && g.cause === 'advance') advanced += (g.before - g.after) / 10_000
      })
      t.use('skill')
      expect(t.battle.skillPoints).toBe(2)
      expect(t.state().hp).toBeCloseTo(0.6 * MAX_HP, 6)
      expect(t.state().energy).toBeCloseTo(energy, 9)
      expect(t.damageBy('SKILL').enemy1).toBeCloseTo(damage, 6)
      expect(t.battle.enemies.maxToughness('enemy1') - t.battle.enemies.toughness('enemy1')).toBeCloseTo(60, 9)
      expect(advanced).toBeCloseTo(0.25, 9)
    }
  })

  it('the Skill\'s HP cost stops at 1 HP and needs a Skill Point', () => {
    const t = setup()
    t.use('skill')
    t.use('skill')
    t.use('skill')
    expect(t.state().hp).toBe(1)
    expect(t.battle.skillPoints).toBe(0)
    expect(t.can('skill')).toBe(false)
  })

  it('at battle start energy below 120 is filled to 120; more is kept', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    expect(t.state().energy).toBeCloseTo(120, 9)
    const full = setup()
    full.battle.party.setEnergy(me, 200)
    full.instance.onBattleStart!({ techniques: false })
    expect(full.state().energy).toBe(200)
  })

  it('the Ultimate needs 240 energy', () => {
    const t = setup()
    t.battle.party.setEnergy(me, 239)
    expect(t.can('ultimate')).toBe(false)
    t.battle.party.setEnergy(me, 240)
    expect(t.can('ultimate')).toBe(true)
  })

  it('no state switches, buffs or Super Break outside the state', () => {
    const t = setup({ profile: { ...generic, toughness: 30 } })
    t.fake.stats.BE = 5
    const c = conditionals(t)
    expect(c.enhancedStateActive).toBe(false)
    expect(c.enhancedStateSpdBuff).toBe(false)
    expect(c.talentDmgReductionBuff).toBe(false)
    expect(c.e1DefShred).toBe(false)
    expect(injected(t)).toEqual([])
    t.use('basic')
    t.use('basic')
    expect(t.battle.enemies.isBroken('enemy1')).toBe(true)
    expect(t.damageBy(SUPER_BREAK_ABILITY)).toEqual({})
  })
})

describe('Complete Combustion', () => {
  it('the Ultimate: energy to 5, advance 100%, SPD +60 (+66 at E5), a countdown at SPD 70, no second Ultimate', () => {
    for (const [eidolon, spd] of [[0, 60], [5, 66]] as const) {
      const t = setup({ eidolon })
      t.combust()
      expect(t.state().energy).toBeCloseTo(5, 9)
      expect(t.battle.timeline.spd(me)).toBeCloseTo(104 + spd, 9)
      expect(t.battle.timeline.gauge(me)).toBeCloseTo(0, 9)
      expect(t.battle.isSummon(countdownId(me))).toBe(true)
      expect(t.battle.timeline.spd(countdownId(me))).toBe(70)
      expect(t.q('complete_combustion')).toBe(true)
      t.battle.party.setEnergy(me, 240)
      expect(t.can('ultimate')).toBe(false)
    }
  })

  it('the conditionals Fribbels gets: state on, Super Break off, and no extra buffs at the default levels', () => {
    const t = setup()
    t.combust()
    expect(conditionals(t)).toMatchObject({
      enhancedStateActive: true,
      enhancedStateSpdBuff: true,
      superBreakDmg: false,
      atkToBeConversion: true,
      talentDmgReductionBuff: true,
      e1DefShred: false,
    })
    expect(injected(t)).toEqual([])
  })

  it('it ends when the countdown\'s turn starts: SPD back, summon gone, Ultimate possible again', () => {
    const t = setup({ cycles: 1 })
    t.combust()
    const turns: string[] = []
    t.battle.timeline.bus.on('turnStart', (turn) => turns.push(turn.unit))
    t.battle.run()
    // SPD 164: turns at 0, 61 and 122 AV; the countdown (SPD 70) at 142.9, before her next.
    expect(turns.filter((id) => !id.startsWith('enemy')).slice(0, 4)).toEqual([me, me, me, countdownId(me)])
    expect(t.q('complete_combustion')).toBe(false)
    expect(t.battle.isSummon(countdownId(me))).toBe(false)
    expect(t.battle.timeline.spd(me)).toBeCloseTo(104, 9)
    t.battle.party.setEnergy(me, 240)
    expect(t.can('ultimate')).toBe(true)
  })

  it('Enhanced Basic ATK: +1 SP, heals 20% Max HP, 200% (220%) ATK, toughness 45, no energy', () => {
    for (const [eidolon, damage] of [[0, 2000], [3, 2200]] as const) {
      const t = setup({ eidolon })
      t.combust()
      t.battle.party.consumeHp(me, 0.5 * MAX_HP, me)
      const energy = t.state().energy
      t.use('basic')
      expect(t.battle.skillPoints).toBe(4)
      expect(t.state().hp).toBeCloseTo(0.7 * MAX_HP, 6)
      expect(t.state().energy).toBeCloseTo(energy, 9)
      expect(t.damageBy('BASIC').enemy1).toBeCloseTo(damage, 6)
      expect(t.battle.enemies.maxToughness('enemy1') - t.battle.enemies.toughness('enemy1')).toBeCloseTo(45, 9)
    }
  })

  it('Outgoing Healing Boost raises the self heal', () => {
    const t = setup()
    t.combust()
    t.battle.party.consumeHp(me, 0.5 * MAX_HP, me)
    t.fake.stats.OHB = 0.5
    t.use('basic')
    expect(t.state().hp).toBeCloseTo(0.8 * MAX_HP, 6)
  })

  it('Enhanced Skill: (200% + 0.2 BE) to the target, (100% + 0.1 BE) to neighbours, BE capped at 360%, toughness 90 / 45', () => {
    for (const [be, main, adjacent] of [[1, 2200, 1100], [3.6, 2720, 1360], [5, 2720, 1360]] as const) {
      const t = setup({ enemies: 3 })
      t.combust()
      t.fake.stats.BE = be
      t.use('skill')
      const by = t.damageBy('SKILL')
      expect(by.enemy2).toBeCloseTo(main, 6)
      expect(by.enemy1).toBeCloseTo(adjacent, 6)
      expect(by.enemy3).toBeCloseTo(adjacent, 6)
      const removed = (id: string) => t.battle.enemies.maxToughness(id) - t.battle.enemies.toughness(id)
      expect([removed('enemy1'), removed('enemy2'), removed('enemy3')].map((x) => Math.round(x * 1e6) / 1e6)).toEqual([45, 90, 45])
    }
  })

  it('E3 raises the Enhanced Skill multiples to 220% and 110%', () => {
    const t = setup({ eidolon: 3, enemies: 3 })
    t.combust()
    t.fake.stats.BE = 1
    t.use('skill')
    expect(t.damageBy('SKILL').enemy2).toBeCloseTo(2400, 6)
    expect(t.damageBy('SKILL').enemy1).toBeCloseTo(1200, 6)
  })

  it('Enhanced Skill: -1 SP (none at E1), heals 25%, no energy', () => {
    for (const [eidolon, sp] of [[0, 2], [1, 3]] as const) {
      const t = setup({ eidolon })
      t.combust()
      t.battle.party.consumeHp(me, 0.5 * MAX_HP, me)
      const energy = t.state().energy
      t.use('skill')
      expect(t.battle.skillPoints).toBe(sp)
      expect(t.state().hp).toBeCloseTo(0.75 * MAX_HP, 6)
      expect(t.state().energy).toBeCloseTo(energy, 9)
    }
  })

  it('at 0 Skill Points the Enhanced Skill is usable only from E1', () => {
    for (const [eidolon, usable] of [[0, false], [1, true]] as const) {
      const t = setup({ eidolon })
      t.combust()
      t.battle.spendSkillPoints(3)
      expect(t.can('skill')).toBe(usable)
    }
  })

  it('Enhanced Skill implants Fire Weakness on the target and neighbours for 2 of their turns', () => {
    const t = setup({ enemies: 5 })
    t.combust()
    t.use('skill')
    const id = `${FIRE_WEAKNESS}:${me}`
    const has = () => t.battle.enemies.ids.map((enemy) => t.battle.timeline.modifiers.has(enemy, id))
    expect(has()).toEqual([false, true, true, true, false])
    const turn = { unit: 'enemy3', serial: 1, index: 1, at: 0, cycle: 1 }
    t.battle.timeline.modifiers.tick(turn, 'turnStart')
    t.battle.timeline.modifiers.tick(turn, 'turnStart')
    expect(has()[2]).toBe(true)
    t.battle.timeline.modifiers.tick({ ...turn, serial: 2 }, 'turnEnd')
    expect(has()[2]).toBe(true)
    t.battle.timeline.modifiers.tick({ ...turn, serial: 3 }, 'turnEnd')
    expect(has()[2]).toBe(false)
  })

  it('refuses the Enhanced Skill when the weaknesses lack Fire, before anything is spent', () => {
    const t = setup({ weaknesses: ['Ice'] })
    t.combust()
    expect(() => t.use('skill')).toThrow(/NOT MODELLED.*Fire Weakness/)
    expect(t.battle.skillPoints).toBe(3)
    const fire = setup({ weaknesses: ['Fire'] })
    fire.combust()
    expect(() => fire.use('skill')).not.toThrow()
  })

  it('E1\'s DEF ignore is on during the Enhanced Skill only', () => {
    const t = setup({ eidolon: 1 })
    t.combust()
    t.fake.requests.length = 0
    t.use('skill')
    expect(t.fake.requests.length).toBeGreaterThan(0)
    expect(t.fake.requests.every((r) => r.attacker.characterConditionals!.e1DefShred === true)).toBe(true)
    expect(conditionals(t).e1DefShred).toBe(false)
    t.fake.requests.length = 0
    t.use('basic')
    expect(t.fake.requests.every((r) => r.attacker.characterConditionals!.e1DefShred === false)).toBe(true)
  })

  it('E1\'s DEF ignore still holds for the Super Break of the Enhanced Skill', () => {
    const t = setup({ eidolon: 1, profile: { ...generic, toughness: 40 } })
    t.combust()
    t.fake.stats.BE = 3
    t.use('skill')
    t.use('skill')
    const supers = t.fake.requests.filter((r) => r.superBreak)
    expect(supers.length).toBeGreaterThan(0)
    expect(supers.every((r) => r.attacker.characterConditionals!.e1DefShred === true)).toBe(true)
  })
})

describe('Firefly Super Break (B2)', () => {
  const superBreakAt = (be: number, member: Partial<MemberSetup> = {}) => {
    const t = setup({ profile: { ...generic, toughness: 45 }, member })
    t.combust()
    t.fake.stats.BE = be
    t.use('basic')
    const from = t.dealt.length
    t.use('basic')
    return t.damageBy(SUPER_BREAK_ABILITY, from).enemy1 ?? 0
  }

  it('nothing below 150%, 100% from 150%, 150% from 300%', () => {
    expect(superBreakAt(1.499)).toBe(0)
    const low = superBreakAt(1.5)
    expect(low).toBeGreaterThan(0)
    expect(superBreakAt(2.999)).toBeCloseTo(low, 9)
    expect(superBreakAt(3) / low).toBeCloseTo(1.5, 9)
    expect(superBreakAt(5) / low).toBeCloseTo(1.5, 9)
  })
})

describe('hit splits (from the script): only the hits after the break count for Super Break', () => {
  /** Super Break of the attack that breaks the enemy, as a share of the same attack on the already broken one. */
  const share = (name: 'basic' | 'skill', combustion: boolean) => {
    const t = setup({ profile: { ...generic, toughness: 20 } })
    if (combustion) t.combust()
    else t.battle.superBreak.grant('test', () => 1)
    t.fake.stats.BE = 1.5
    t.use(name)
    const first = t.damageBy(SUPER_BREAK_ABILITY).enemy1 ?? 0
    const from = t.dealt.length
    t.use(name)
    return first / t.damageBy(SUPER_BREAK_ABILITY, from).enemy1!
  }

  it('Enhanced Basic ATK: 15% x4 then 40%', () => {
    expect(share('basic', true)).toBeCloseTo(0.55, 9)
  })

  it('Enhanced Skill: the same split', () => {
    expect(share('skill', true)).toBeCloseTo(0.7, 9)
  })

  it('Skill: 40% then 60% (a Super Break from someone else reads it)', () => {
    expect(share('skill', false)).toBeCloseTo(0.6, 9)
  })
})

describe('B1: Weakness Breaks delay the countdown', () => {
  /** How far the countdown was pushed back, as a fraction of a turn. */
  const delayed = (t: T) => {
    let total = 0
    t.battle.timeline.bus.on('gaugeChanged', (g) => {
      if (g.unit === countdownId(me) && g.cause === 'delay') total += (g.after - g.before) / 10_000
    })
    return () => total
  }

  it('10% per break by an enhanced attack', () => {
    const t = setup({ profile: { ...generic, toughness: 45 } })
    t.combust()
    const total = delayed(t)
    t.use('basic')
    expect(t.battle.enemies.isBroken('enemy1')).toBe(true)
    expect(total()).toBeCloseTo(0.1, 9)
    expect(t.q('countdown_delays')).toBe(1)
  })

  it('at most 3 times per Complete Combustion, and the count starts again with the next one', () => {
    const t = setup({ enemies: 3, cycles: 2 })
    t.combust()
    // Extra break events during her own enhanced attack stand in for more enemies than the attack reaches.
    t.battle.timeline.bus.on('damageDealt', (d) => {
      for (let i = 0; i < 2; i++) {
        t.battle.timeline.bus.emit('weaknessBroken', { enemy: d.enemy, attacker: me, element: 'Fire', at: 0, cycle: 1 })
      }
    })
    const total = delayed(t)
    t.use('skill')
    t.use('skill')
    expect(total()).toBeCloseTo(0.3, 9)
    // The countdown ends the state.
    t.battle.run()
    expect(t.q('complete_combustion')).toBe(false)
    t.combust()
    const again = delayed(t)
    t.use('skill')
    expect(again()).toBeCloseTo(0.3, 9)
  })

  it('a break by someone else, or outside an enhanced attack, does nothing', () => {
    const t = setup()
    t.combust()
    const total = delayed(t)
    const broken = (attacker: string) =>
      t.battle.timeline.bus.emit('weaknessBroken', { enemy: 'enemy1', attacker, element: 'Fire', at: 0, cycle: 1 })
    broken(me)
    broken('ally')
    expect(total()).toBe(0)
  })
})

describe('E2: an extra turn', () => {
  const broken = { ...generic, toughness: 45 }

  it('E0 gets none; E2 gets one for a break by an enhanced attack', () => {
    for (const [eidolon, turns] of [[0, 0], [2, 1]] as const) {
      const t = setup({ eidolon, profile: broken })
      t.combust()
      t.use('basic')
      expect(extraTurns(t)).toBe(turns)
    }
  })

  it('once until her next regular turn: an extra turn does not reset it, a regular one does', () => {
    const t = setup({ eidolon: 2, enemies: 3 })
    t.combust()
    t.battle.timeline.bus.on('damageDealt', (d) => {
      t.battle.timeline.bus.emit('weaknessBroken', { enemy: d.enemy, attacker: me, element: 'Fire', at: 0, cycle: 1 })
    })
    t.use('skill')
    expect(extraTurns(t)).toBe(1)
    t.turnStart(true)
    t.use('skill')
    expect(extraTurns(t)).toBe(1)
    expect(t.q('e2_ready')).toBe(false)
    t.turnStart(false)
    expect(t.q('e2_ready')).toBe(true)
    t.use('skill')
    expect(extraTurns(t)).toBe(2)
  })
})

describe('Talent', () => {
  const reduction = (t: T) => 1 - t.battle.party.damageTakenMultiplier(me)

  it('DMG reduction grows linearly with missing HP and is full (40%, 44% at E5) at 20% HP', () => {
    for (const [eidolon, max] of [[0, 0.4], [5, 0.44]] as const) {
      const t = setup({ eidolon })
      expect(reduction(t)).toBe(0)
      t.battle.party.consumeHp(me, 0.4 * MAX_HP, me)
      expect(reduction(t)).toBeCloseTo(max / 2, 9)
      t.battle.party.consumeHp(me, 0.4 * MAX_HP, me)
      expect(reduction(t)).toBeCloseTo(max, 9)
      t.battle.party.consumeHp(me, 0.1 * MAX_HP, me)
      expect(reduction(t)).toBeCloseTo(max, 9)
      t.battle.party.heal(me, MAX_HP, me)
      expect(reduction(t)).toBeCloseTo(0, 9)
    }
  })

  it('full in Complete Combustion at any HP, and back to the HP value after it', () => {
    const t = setup()
    t.combust()
    expect(reduction(t)).toBeCloseTo(0.4, 9)
    t.battle.run()
    expect(t.q('complete_combustion')).toBe(false)
    const missing = 1 - t.state().hp / MAX_HP
    expect(reduction(t)).toBeCloseTo(0.4 * Math.min(1, missing / 0.8), 9)
  })
})

describe('ability levels and locked traces', () => {
  it('a lower Ultimate level lowers SPD and Break DMG; a locked B1 takes its Break Effect back', () => {
    const t = setup({ member: { levels: levelView((l) => { l.abilities.ult = 9; l.majorTraces[0] = false }) } })
    t.combust()
    const buffs = injected(t)
    expect(buffs.filter((b) => b.stat === 'VULNERABILITY').map((b) => b.damageType)).toEqual(['BREAK', 'SUPER_BREAK'])
    for (const b of buffs.filter((x) => x.stat === 'VULNERABILITY')) expect(b.value).toBeLessThan(0)
    expect(buffs.find((b) => b.stat === 'SPD')!.value).toBeLessThan(0)
    expect(buffs.find((b) => b.stat === 'BREAK_EFFECT')!.value).toBeCloseTo(-0.25, 9)
    expect(t.battle.timeline.spd(me)).toBeCloseTo(104 + 60 + buffs.find((b) => b.stat === 'SPD')!.value, 9)
  })

  it('a locked B2 gives no Super Break, a locked B3 no ATK conversion', () => {
    const t = setup({ profile: { ...generic, toughness: 45 }, member: { levels: levelView((l) => { l.majorTraces[1] = false; l.majorTraces[2] = false }) } })
    t.combust()
    t.fake.stats.BE = 4
    t.use('basic')
    t.use('basic')
    expect(t.damageBy(SUPER_BREAK_ABILITY)).toEqual({})
    expect(conditionals(t).atkToBeConversion).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitShape, MemberSetup } from '../battle/battle'
import { onSummonTurn } from '../battle/testing'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { CombatStats, DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { E4_SPD_BUFF, Feixiao, feixiaoScalings, SKILL_ATK, TALENT_DMG } from './feixiao'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% of the scaling stat for every hit, whatever the state. */
function makeKernel(requests: DamageRequest[], breakEfficiency = 0): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(structuredClone(request))
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 0 }] }, breakEfficiency ? ({ breakEfficiency } as CombatStats) : undefined)
    },
  }
}

type AllyMove = { kind: EngineEvents['actionUsed']['kind'], shape?: HitShape }
const MOVES: Record<string, AllyMove> = {
  basic: { kind: 'basic', shape: { shape: 'single', scaling: 1 } },
  fua: { kind: 'followUp', shape: { shape: 'single', scaling: 1 } },
  buff: { kind: 'skill' },
  zone: { kind: 'trigger', shape: { shape: 'aoe', scaling: 1 } },
}

function allyKit(characterId = '1308'): Kit {
  return {
    characterId,
    path: 'Nihility',
    element: 'Lightning',
    maxEnergy: 0,
    create: (battle, self) => ({
      actions: Object.fromEntries(Object.entries(MOVES).map(([name, move]) => [name, {
        kind: 'basic' as const,
        canUse: () => true,
        use: (target?: string) =>
          battle.performAction(self.key, name, move.kind, () => {
            if (move.shape) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ hit: 0, ...move.shape, ...(target && { target }) }] })
          }),
      }])),
      attackerState: () => ({}),
      teammateState: () => ({}),
    }),
  }
}

const levelView = (eidolon: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1220', 0)!
  const levels = maxLevels(table, eidolon)
  change(levels)
  return new LevelView(table, levels, eidolon)
}

interface Options {
  eidolon?: number
  techniques?: boolean
  levels?: LevelView
  breakEfficiency?: number
  overrides?: Partial<BattleSetup>
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const requests: DamageRequest[] = []
  const fx: MemberSetup = {
    key: 'fx',
    kit: Feixiao,
    eidolon,
    affinitiveEidolon: false,
    ...(options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1220', lightConeId: '23031', eidolon, superimposition: 1 }, build: noBuild },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit(),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [fx, ally],
    policy: [{ unit: 'fx', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests, options.breakEfficiency),
    ...options.overrides,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: options.techniques ?? false })

  const actions: EngineEvents['actionUsed'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  const attacks: EngineEvents['attackResolved'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))

  const me = battle.member('fx').instance
  const read = (name: string) => me.quantities![name]!() as number
  const use = (name: string, target?: string) => me.actions[name]!.use(target)
  const act = (name: string, target?: string) => battle.member('ally').instance.actions[name]!.use(target)
  /** Fills Aureus with her own Basic ATKs (1 per 2). */
  const charge = (points: number) => {
    while (read('flying_aureus') < points) use('basic')
  }
  const turn = (unit: string, phase: 'turnStart' | 'turnEnd', serial: number) =>
    battle.timeline.bus.emit(phase, { unit, serial, index: serial, at: 0, cycle: 1 })
  /** A turn of `unit` with `act` in it, ticking durations as the timeline does. */
  const myTurn = (serial: number, body: () => void = () => {}) => {
    turn('fx', 'turnStart', serial)
    body()
    turn('fx', 'turnEnd', serial)
    battle.timeline.modifiers.tick({ unit: 'fx', serial, index: serial, at: 0, cycle: 1 }, 'turnEnd')
  }
  const fua = () => actions.filter((a) => a.action === 'talent_follow_up')
  const has = (name: string) => battle.timeline.modifiers.has('fx', `${name}:fx`)
  const [left, mid, right] = battle.enemies.ids as [string, string, string]
  return { battle, requests, actions, dealt, attacks, me, read, use, act, charge, turn, myTurn, fua, has, left, mid, right }
}

const damage = (list: EngineEvents['actionUsed'][]) => list.reduce((n, a) => n + a.damage, 0)

describe('Feixiao: declaration', () => {
  it('is Hunt, Wind, no energy bar', () => {
    expect([Feixiao.path, Feixiao.element, Feixiao.maxEnergy, Feixiao.abilityVersions]).toEqual(['Hunt', 'Wind', 0, [0]])
  })

  it('takes its multiples by eidolon (E3: basic and ult; E5: skill and talent)', () => {
    expect(feixiaoScalings(0)).toEqual({ basic: 1, skill: 2, ultHit: 0.6, ultBonus: 0.3, ultFinal: 1.6, talent: 1.1 })
    expect(feixiaoScalings(3)).toEqual({ basic: 1.1, skill: 2, ultHit: 0.648, ultBonus: 0.33, ultFinal: 1.728, talent: 1.1 })
    expect(feixiaoScalings(5)).toEqual({ basic: 1.1, skill: 2.2, ultHit: 0.648, ultBonus: 0.33, ultFinal: 1.728, talent: 1.21 })
  })
})

describe('Feixiao: Flying Aureus', () => {
  it('starts with 3 (trace), and the technique adds 1', () => {
    expect(setup().read('flying_aureus')).toBe(3)
    expect(setup({ techniques: true }).read('flying_aureus')).toBe(4)
    const locked = setup({ levels: levelView(0, (l) => { l.majorTraces = [false, true, true] }) })
    expect(locked.read('flying_aureus')).toBe(0)
  })

  it('1 point per 2 attacks; non-attacks and triggers do not count', () => {
    const t = setup()
    t.use('basic')
    expect([t.read('flying_aureus'), t.read('attack_count')]).toEqual([3, 1])
    t.use('basic')
    expect([t.read('flying_aureus'), t.read('attack_count')]).toEqual([4, 0])
    t.act('buff')
    t.act('zone')
    expect(t.read('attack_count')).toBe(0)
  })

  it('a teammate attack counts, and so does the Follow-Up it sets off', () => {
    const t = setup()
    t.act('basic')
    expect([t.read('flying_aureus'), t.read('attack_count')]).toEqual([4, 0])
  })

  it('caps at 12, holding one point back for after the Ultimate', () => {
    const t = setup()
    t.charge(12)
    for (let i = 0; i < 9; i++) t.use('basic')
    expect([t.read('flying_aureus'), t.read('attack_count')]).toEqual([12, 2])
    t.use('ultimate')
    // 12 - 6, then the held point: 7.
    expect([t.read('flying_aureus'), t.read('attack_count')]).toEqual([7, 0])
  })

  it('the Ultimate costs 6, needs 6, and its attack does not count', () => {
    const t = setup()
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    t.charge(5)
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    t.charge(6)
    expect(t.me.actions.ultimate!.canUse()).toBe(true)
    t.use('ultimate')
    expect([t.read('flying_aureus'), t.read('attack_count')]).toEqual([0, 0])
  })

  it('Heavenpath: at the start of her turn, 1 attack if the Talent launched nothing since the last one', () => {
    const t = setup()
    t.turn('fx', 'turnStart', 1)
    expect(t.read('attack_count')).toBe(1)
    t.act('basic') // ally attack 1 and the Talent (1): 1 + 2 = 3, so +1 point and 1 left
    expect(t.read('attack_count')).toBe(1)
    t.turn('fx', 'turnStart', 2)
    expect(t.read('attack_count')).toBe(1)
    t.turn('fx', 'turnStart', 3)
    expect([t.read('attack_count'), t.read('flying_aureus')]).toEqual([0, 5])
  })

  it('a locked Heavenpath adds nothing at the start of her turn', () => {
    const t = setup({ levels: levelView(0, (l) => { l.majorTraces = [false, true, true] }) })
    t.turn('fx', 'turnStart', 1)
    expect(t.read('attack_count')).toBe(0)
  })
})

describe('Feixiao: Talent', () => {
  it('one Follow-Up after a teammate attacks, once per turn of hers: 110%, 15 toughness, on the target', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.left)
    t.act('basic', t.left)
    t.act('basic', t.left)
    expect(t.fua()).toHaveLength(1)
    expect(damage(t.fua())).toBeCloseTo(1100, 9)
    expect(before - t.battle.enemies.toughness(t.left)).toBeCloseTo(30 * 0 + 15, 9)
    t.turn('ally', 'turnStart', 1)
    t.act('basic')
    expect(t.fua()).toHaveLength(1)
    t.turn('fx', 'turnStart', 2)
    t.act('basic')
    expect(t.fua()).toHaveLength(2)
  })

  it('her own attacks, non-attacks, triggers and summons set off nothing', () => {
    const t = setup()
    t.use('basic')
    t.act('buff')
    t.act('zone')
    expect(t.fua()).toHaveLength(0)
    onSummonTurn(t.battle, 'ally', () => {
      const count = [t.read('attack_count'), t.fua().length]
      t.act('basic')
      expect([t.read('attack_count'), t.fua().length]).toEqual(count)
    })
  })

  it('the Follow-Up has the DMG buff, for 2 turns counted at her turn end', () => {
    const t = setup()
    t.act('basic')
    const request = t.requests.filter((r) => r.attacker.characterId === '1220').at(-1)!
    expect(request.attacker.characterConditionals?.talentDmgBuff).toBe(true)
    t.myTurn(1)
    expect(t.has(TALENT_DMG)).toBe(true)
    t.turn('fx', 'turnStart', 2)
    expect(t.has(TALENT_DMG)).toBe(true)
    t.myTurn(2)
    expect(t.has(TALENT_DMG)).toBe(false)
  })
})

describe('Feixiao: Skill', () => {
  it('200%, 1 SP, 60 toughness, then a Follow-Up that leaves the once-per-turn', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.right)
    t.use('skill', t.right)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.actions.map((a) => a.action)).toEqual(['skill', 'talent_follow_up'])
    expect(damage(t.actions)).toBeCloseTo(2000 + 1100, 9)
    expect(before - t.battle.enemies.toughness(t.right)).toBeCloseTo(75, 9)
    expect(t.read('talent_ready')).toBe(true)
    t.act('basic')
    expect(t.fua()).toHaveLength(2)
  })

  it('Boltcatch: ATK up for the Skill itself and 3 turns, counted at turn end', () => {
    const t = setup()
    t.turn('fx', 'turnStart', 1)
    t.use('skill')
    expect(t.requests[0]!.attacker.characterConditionals?.skillAtkBuff).toBe(true)
    for (const serial of [2, 3]) t.myTurn(serial)
    expect(t.has(SKILL_ATK)).toBe(true)
    t.turn('fx', 'turnStart', 4)
    expect(t.has(SKILL_ATK)).toBe(true)
    t.myTurn(4)
    expect(t.has(SKILL_ATK)).toBe(false)
    const locked = setup({ levels: levelView(0, (l) => { l.majorTraces = [true, true, false] }) })
    locked.use('skill')
    expect(locked.has(SKILL_ATK)).toBe(false)
  })

  it('needs a Skill Point, and only targets enemies', () => {
    const t = setup()
    for (let i = 0; i < 3; i++) t.use('skill')
    expect(t.me.actions.skill!.canUse()).toBe(false)
    expect(() => t.use('skill', 'ally')).toThrow(/not an enemy/)
  })
})

describe('Feixiao: Ultimate', () => {
  it('6 hits of 90% and one of 160%: 700%, split 10/90 only when broken', () => {
    const t = setup()
    t.charge(6)
    t.actions.length = 0
    t.attacks.length = 0
    t.use('ultimate')
    expect(damage(t.actions)).toBeCloseTo(7000, 6)
    expect(t.attacks).toHaveLength(7)
    expect(t.attacks[0]!.parts.map((p) => (p as { scaling: number }).scaling)).toEqual([expect.closeTo(0.9, 9)])
  })

  it('takes 15 toughness a hit ignoring Weakness, doubled while not broken; the hit after the break is priced broken', () => {
    const t = setup({ overrides: { weaknesses: ['Fire'] } })
    t.charge(6)
    // 70 toughness left: two hits of 30 leave 10, the third breaks.
    t.battle.enemies.reduceToughness(t.mid, t.battle.enemies.toughness(t.mid) - 70)
    t.attacks.length = 0
    t.requests.length = 0
    t.use('ultimate')
    const removed = t.attacks.map((a) => a.parts.reduce((n, p) => n + (p.toughness ?? 0), 0))
    expect(removed).toEqual([30, 30, 30, 15, 15, 15, 0])
    expect(t.attacks.map((a) => a.parts.length)).toEqual([1, 1, 1, 2, 2, 2, 1])
    expect(t.attacks[3]!.parts.map((p) => (p as { scaling: number }).scaling)).toEqual([expect.closeTo(0.09, 9), expect.closeTo(0.81, 9)])
    expect(t.battle.enemies.isBroken(t.mid)).toBe(true)
    // Fribbels forces the enemy broken when this switch is on, so it follows each enemy.
    expect(t.me.attackerState(t.mid).characterConditionals?.weaknessBrokenUlt).toBe(true)
    expect(t.me.attackerState(t.left).characterConditionals?.weaknessBrokenUlt).toBe(false)
  })

  it('its +100% Weakness Break Efficiency adds to her own', () => {
    const t = setup({ breakEfficiency: 0.5 })
    t.charge(6)
    t.attacks.length = 0
    const before = t.battle.enemies.toughness(t.mid)
    t.use('ultimate')
    const first = t.attacks[0]!.parts[0]!.toughness!
    // 15 x (1 + 0.5 + 1) removed after the engine's x1.5.
    expect(first * 1.5).toBeCloseTo(37.5, 9)
    expect(before).toBeGreaterThan(0)
  })

  it('E1: the hits take x1.0 to x1.5, the last x1.5', () => {
    const t = setup({ eidolon: 1 })
    t.charge(6)
    t.attacks.length = 0
    t.actions.length = 0
    t.use('ultimate')
    // 0.9 x (1.0 + 1.1 + 1.2 + 1.3 + 1.4 + 1.5) + 1.6 x 1.5
    expect(damage(t.actions)).toBeCloseTo(1000 * (0.9 * 7.5 + 2.4), 6)
    expect(t.requests.at(-1)!.attacker.characterConditionals?.e1OriginalDmgBoost).toBe(false)
  })

  it('E3: 97.8% a hit and 172.8%', () => {
    const t = setup({ eidolon: 3 })
    t.charge(6)
    t.actions.length = 0
    t.use('ultimate')
    // E1 is on at E3.
    expect(damage(t.actions)).toBeCloseTo(1000 * (0.978 * 7.5 + 1.728 * 1.5), 6)
  })
})

describe('Feixiao: eidolons', () => {
  it('E2: each ally Follow-Up is a whole point, up to 6 between the ends of her turns', () => {
    const t = setup({ eidolon: 2 })
    for (let i = 0; i < 6; i++) t.act('fua')
    // The first ally FUA also sets off her Talent (also a Follow-Up): 6 E2 uses in the first 5 calls plus the Talent.
    expect(t.read('flying_aureus')).toBe(9)
    expect(t.read('attack_count')).toBe(1)
    t.turn('fx', 'turnEnd', 1)
    t.act('fua')
    expect([t.read('flying_aureus'), t.read('attack_count')]).toEqual([10, 1])
    const plain = setup({ eidolon: 1 })
    plain.act('fua')
    expect([plain.read('flying_aureus'), plain.read('attack_count')]).toEqual([4, 0])
  })

  it('E2: her Basic ATK is not a Follow-Up', () => {
    const t = setup({ eidolon: 2 })
    t.use('basic')
    expect(t.read('attack_count')).toBe(1)
  })

  it('E4: Follow-Up toughness doubled and +8% SPD for 2 turns', () => {
    const t = setup({ eidolon: 4 })
    const before = t.battle.enemies.toughness(t.mid)
    const spd = t.battle.timeline.spd('fx')
    t.act('buff')
    t.act('basic')
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(30, 9)
    expect(t.battle.timeline.spd('fx')).toBeCloseTo(spd + 8, 9)
    t.myTurn(1)
    expect(t.has(E4_SPD_BUFF)).toBe(true)
    t.myTurn(2)
    expect(t.has(E4_SPD_BUFF)).toBe(false)
    expect(setup({ eidolon: 3 }).has(E4_SPD_BUFF)).toBe(false)
  })

  it('E6: the Follow-Up deals +140%', () => {
    const t = setup({ eidolon: 6 })
    t.act('basic')
    expect(damage(t.fua())).toBeCloseTo(1000 * (1.21 + 1.4), 6)
  })
})

describe('Feixiao: levels and states', () => {
  it('a lower Talent level lowers the Follow-Up and injects the DMG difference', () => {
    const t = setup({ levels: levelView(0, (l) => { l.abilities.talent = 6 }) })
    t.act('basic')
    expect(damage(t.fua())).toBeCloseTo(825, 6)
    const buffs = t.requests.filter((r) => r.attacker.characterId === '1220').at(-1)!.injectedBuffs!
    expect(buffs.map((b) => [b.stat, Math.round(b.value * 100)])).toEqual([['DMG_PERCENT', -15]])
  })

  it('a locked Formshift takes the Follow-Up CRIT DMG away', () => {
    const t = setup({ levels: levelView(0, (l) => { l.majorTraces = [true, false, true] }) })
    t.use('basic')
    expect(t.requests.at(-1)!.injectedBuffs).toEqual([{ stat: 'CRIT_DMG', value: -0.36, target: 'self', damageType: 'FUA', label: 'Formshift locked' }])
  })

  it('gives her teammates nothing', () => {
    const t = setup()
    expect(t.me.teammateState(t.battle.member('ally'), t.mid)).toEqual({})
  })
})

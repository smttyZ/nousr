import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, maxLevels, loadLevelTable } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { concertoCountdownId, E2_SPD_MODIFIER, Robin, robinScalings, SKILL_MODIFIER } from './robin'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Her ATK without Concerto; in Concerto the fake kernel adds 22.8% of it and 200, as Fribbels does at E0. */
const ROBIN_ATK = 1600
/** Per 100% of the multiple: Basic 1,000, the Concerto hit 500 (900 with the raised CRIT DMG). */
const BASIC_UNIT = 1000
const HIT_UNIT = 500
const HIT_UNIT_E6 = 900

function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const c = request.attacker.characterConditionals ?? {}
      const singing = c.concertoActive === true
      const ATK = request.attacker.characterId === '1309' ? (singing ? ROBIN_ATK * 1.228 + 200 : ROBIN_ATK) : 1000
      const stats = { ATK, DEF: 0, HP: 1, SPD: 100, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 }
      if (request.attacker.characterId !== '1309') return fakeResult({ BASIC: [{ damage: 100, scaling: 1 }] }, stats)
      const unit = c.e6UltCDBoost === true ? HIT_UNIT_E6 : HIT_UNIT
      // Her multiple is the text's at the eidolon; the kit asks for its own.
      return fakeResult(
        { BASIC: [{ damage: BASIC_UNIT, scaling: 1 }], UNIQUE: singing ? [{ damage: unit * 1.2, scaling: 1.2 }] : [] },
        stats,
      )
    },
  }
}

/** A plain ally: a Basic ATK, a non-attacking Skill, a Skill that attacks, a `trigger`, a follow-up summon's attack and a memosprite. */
const allyKit = (): Kit => ({
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 100,
  create: (battle, self) => {
    const hit = () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    const wrap = (name: string, kind: EngineEvents['actionUsed']['kind'], body: () => void) => ({
      kind: 'basic' as const,
      canUse: () => true,
      use: () => battle.performAction(self.key, name, kind, body),
    })
    return {
      actions: {
        basic: wrap('basic', 'basic', hit),
        buff: wrap('buff', 'skill', () => {}),
        aoe: wrap('aoe', 'skill', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })),
        bounce: wrap('bounce', 'skill', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'blast', scaling: 1, adjacent: 1, hit: 0 }] })),
        trigger: wrap('trigger', 'trigger', hit),
        summon: {
          kind: 'basic',
          canUse: () => true,
          use: () => {
            const id = `${self.key}.turret`
            if (!battle.isSummon(id)) {
              battle.addSummon({ id, owner: self.key, baseSpd: 1, takeTurn: () => battle.performAction(self.key, 'turret', 'followUp', hit) })
              battle.timeline.advance(id, 1)
            }
          },
        },
        memo: {
          kind: 'basic',
          canUse: () => true,
          use: () => {
            const id = `${self.key}.sprite`
            if (!battle.isMemosprite(id)) {
              battle.addMemosprite({ id, owner: self.key, name: 'test_sprite', maxHp: 1e9, baseAggro: 1, baseSpd: 50, takeTurn: () => {} })
            }
          },
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const robinSetup = (eidolon: number, levels?: LevelView): MemberSetup => ({
  key: 'robin',
  kit: Robin,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: '1309', lightConeId: '23026', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})
const allySetup = (key: string, baseSpd: number): MemberSetup => ({
  key,
  kit: allyKit(),
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1e6, def: 1000, baseSpd },
  kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
})

interface Options {
  policy?: Rule[]
  techniques?: boolean
  cycles?: number
  enemies?: number
  energy?: number
  levels?: LevelView
  start?: boolean
}

function setup(eidolon = 0, options: Options = {}) {
  const requests: DamageRequest[] = []
  const members = [robinSetup(eidolon, options.levels), allySetup('a', 90), allySetup('b', 80)]
  const setupArg: BattleSetup = {
    members,
    policy: options.policy ?? members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 1,
    start: { energy: options.energy ?? 0, skillPoints: 5, techniques: false },
    kernel: makeKernel(requests),
  }
  const battle = new Battle(setupArg)
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const robin = battle.member('robin').instance
  if (options.start !== false) robin.onBattleStart!({ techniques: options.techniques ?? false })
  const q = (name: string) => robin.quantities![name]!()
  const me = () => battle.party.get('robin')
  return { battle, requests, dealt, actions, robin, q, me }
}
type Setup = ReturnType<typeof setup>

const use = (battle: Battle, who: string, action: string) => battle.member(who).instance.actions[action]!.use()
const sing = (t: Setup) => {
  t.battle.party.setEnergy('robin', 160)
  use(t.battle, 'robin', 'ultimate')
}
const mate = (r: DamageRequest) => r.teammates.find((m) => m.characterId === '1309')!.characterConditionals!
const lastMate = (t: Setup) => mate(t.requests.filter((r) => r.attacker.characterId === 'ally').at(-1)!)
const added = (t: Setup) => t.dealt.filter((d) => d.ability === 'UNIQUE')
const addedTotal = (t: Setup) => added(t).reduce((sum, d) => sum + d.damage, 0)

describe('Basic ATK and Skill', () => {
  it('Basic ATK: +1 Skill Point, 20 energy and 100% of ATK (110% at E5)', () => {
    for (const [eidolon, multiple] of [[0, 1], [5, 1.1]] as const) {
      const t = setup(eidolon)
      const sp = t.battle.skillPoints - 1
      t.battle.spendSkillPoints(1)
      use(t.battle, 'robin', 'basic')
      expect(t.battle.skillPoints).toBe(sp + 1)
      // 20 (Basic) + the Talent's 2 for her own attack (3 at E2).
      expect(t.me().energy).toBeCloseTo(eidolon >= 2 ? 23 : 22, 9)
      expect(t.dealt[0]!.damage).toBeCloseTo(BASIC_UNIT * multiple, 9)
    }
  })

  it('Skill: a Skill Point, 30 + 5 energy, and all allies\' DMG buff for 3 of her turn starts', () => {
    const t = setup()
    use(t.battle, 'robin', 'skill')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.me().energy).toBe(35)
    use(t.battle, 'a', 'basic')
    expect(lastMate(t).skillDmgBuff).toBe(true)
    const m = t.battle.timeline.modifiers.get('robin', SKILL_MODIFIER)!
    expect(m.duration).toMatchObject({ turns: 3, tick: 'turnStart', clock: 'robin' })
  })

  it('the Skill buff is up after two of her turn starts and gone at the third', () => {
    const t = setup(0, { cycles: 4, policy: [{ unit: 'robin', use: 'skill', when: [{ what: 'robin.skill_turns_left', max: 0 }] }, { unit: 'robin', use: 'basic', when: [] }, { unit: 'a', use: 'buff', when: [] }, { unit: 'b', use: 'buff', when: [] }] })
    const seen: unknown[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'robin') seen.push([a.action, t.q('skill_turns_left')])
    })
    t.battle.run()
    expect(seen.slice(0, 4)).toEqual([['skill', 3], ['basic', 2], ['basic', 1], ['skill', 3]])
  })

  it('the trace\'s 5 energy is lost when B3 is locked', () => {
    const table = loadLevelTable('1309', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, true, false]
    const t = setup(0, { levels: new LevelView(table, levels, 0) })
    use(t.battle, 'robin', 'skill')
    expect(t.me().energy).toBe(30)
  })
})

describe('battle start', () => {
  it('advances her 25% (B1), and the technique gives 5 energy', () => {
    const t = setup(0, { techniques: true })
    expect(t.battle.timeline.gauge('robin')).toBe(7500)
    expect(t.me().energy).toBe(5)
    expect(setup().me().energy).toBe(0)
  })

  it('does not advance her with B1 locked', () => {
    const table = loadLevelTable('1309', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [false, true, true]
    const t = setup(0, { levels: new LevelView(table, levels, 0) })
    expect(t.battle.timeline.gauge('robin')).toBe(10000)
  })
})

describe('Concerto', () => {
  it('costs 160 energy, gives 5, takes her out of the order and puts a SPD 90 countdown in it', () => {
    const t = setup()
    expect(t.robin.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('robin', 160)
    expect(t.robin.actions.ultimate!.canUse()).toBe(true)
    use(t.battle, 'robin', 'ultimate')
    expect(t.me().energy).toBe(5)
    expect(t.q('concerto')).toBe(true)
    expect(t.battle.timeline.isSuspended('robin')).toBe(true)
    const id = concertoCountdownId('robin')
    expect(t.battle.timeline.av(id)).toBeCloseTo(10000 / 90, 9)
    t.battle.party.setEnergy('robin', 160)
    expect(t.robin.actions.ultimate!.canUse()).toBe(false)
  })

  it('advances every teammate and memosprite, keeping the order they were due in', () => {
    const t = setup()
    use(t.battle, 'a', 'memo')
    sing(t)
    expect(t.battle.timeline.order().slice(0, 3).map((o) => [o.unit, o.av])).toEqual([['a', 0], ['b', 0], ['a.sprite', 0]])
  })

  it('ends when the countdown\'s turn comes: she returns and acts next, before others due at once', () => {
    const t = setup(0, { cycles: 2, energy: 1, policy: [
      { unit: 'robin', use: 'ultimate', when: [{ what: 'battle.cycle', max: 1 }] },
      { unit: 'robin', use: 'basic', when: [] },
      { unit: 'a', use: 'buff', when: [] },
      { unit: 'b', use: 'buff', when: [] },
    ] })
    const log: [string, number][] = []
    t.battle.timeline.bus.on('actionUsed', (a) => log.push([`${a.actor}.${a.action}`, a.at]))
    t.battle.run()
    const robinActions = log.filter(([name]) => name.startsWith('robin.'))
    expect(robinActions.map(([name]) => name)).toEqual(['robin.ultimate', 'robin.basic', 'robin.basic'].slice(0, robinActions.length))
    expect(robinActions[1]![1]).toBeCloseTo(10000 / 90, 9)
    expect(t.q('concerto')).toBe(false)
    expect(t.battle.isSummon(concertoCountdownId('robin'))).toBe(false)
    expect(t.battle.timeline.isSuspended('robin')).toBe(false)
  })

  it('has no action for her: an Ultimate used on her own turn takes that turn', () => {
    const t = setup()
    sing(t)
    const before = [t.battle.skillPoints, t.actions.length]
    use(t.battle, 'robin', 'basic')
    use(t.battle, 'robin', 'skill')
    expect([t.battle.skillPoints, t.actions.length]).toEqual(before)
    expect(t.robin.actions.skill!.canUse()).toBe(true)
  })

  it('goes at once when she is downed', () => {
    const t = setup(2)
    sing(t)
    t.battle.party.takeDamage('robin', 1e9, 'enemy1')
    expect(t.q('concerto')).toBe(false)
    expect(t.battle.isSummon(concertoCountdownId('robin'))).toBe(false)
    expect(t.battle.timeline.modifiers.has('a', E2_SPD_MODIFIER)).toBe(false)
    use(t.battle, 'a', 'basic')
    expect(added(t)).toHaveLength(0)
    expect(lastMate(t)).toMatchObject({ concertoActive: false, talentCdBuff: false, skillDmgBuff: false })
  })

  it('switches a teammate\'s buffs live, with her ATK without the buff itself', () => {
    const t = setup()
    use(t.battle, 'a', 'basic')
    expect(lastMate(t)).toMatchObject({ concertoActive: false, teammateATKValue: 0, e1UltResPen: false, e2UltSpdBuff: false, e4TeamResBuff: false, talentCdBuff: true, traceFuaCdBoost: true })
    sing(t)
    use(t.battle, 'a', 'basic')
    expect(lastMate(t)).toMatchObject({ concertoActive: true, teammateATKValue: ROBIN_ATK, e1UltResPen: false, e2UltSpdBuff: false, e4TeamResBuff: false })
  })

  it('switches E1, E2 and E4 from their eidolons, and B2 off when locked', () => {
    for (const [eidolon, on] of [[0, [false, false, false]], [1, [true, false, false]], [2, [true, true, false]], [4, [true, true, true]]] as const) {
      const t = setup(eidolon)
      sing(t)
      use(t.battle, 'a', 'basic')
      expect([lastMate(t).e1UltResPen, lastMate(t).e2UltSpdBuff, lastMate(t).e4TeamResBuff], `E${eidolon}`).toEqual(on)
    }
    const table = loadLevelTable('1309', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    const t = setup(0, { levels: new LevelView(table, levels, 0) })
    use(t.battle, 'a', 'basic')
    expect(lastMate(t).traceFuaCdBoost).toBe(false)
  })
})

describe('Additional DMG', () => {
  it('follows every ally attack in Concerto, 120% of her ATK (129.6% at E3), credited to her', () => {
    for (const [eidolon, multiple] of [[0, 1.2], [3, 1.296]] as const) {
      const t = setup(eidolon)
      use(t.battle, 'a', 'basic')
      expect(added(t)).toHaveLength(0)
      sing(t)
      use(t.battle, 'a', 'basic')
      use(t.battle, 'b', 'basic')
      expect(added(t).map((d) => d.attacker)).toEqual(['robin', 'robin'])
      expect(addedTotal(t)).toBeCloseTo(2 * HIT_UNIT * multiple, 9)
    }
  })

  it('is one instance per attack, split over the enemies it hit', () => {
    const t = setup(0, { enemies: 3 })
    sing(t)
    use(t.battle, 'a', 'aoe')
    expect(added(t)).toHaveLength(3)
    expect(added(t).map((d) => d.damage)).toEqual([expect.closeTo(200, 9), expect.closeTo(200, 9), expect.closeTo(200, 9)])
  })

  it('does not follow a Skill with no attack, a trigger, or a summon\'s attack; none of them gives energy', () => {
    const t = setup()
    sing(t)
    use(t.battle, 'a', 'buff')
    use(t.battle, 'a', 'trigger')
    expect(added(t)).toHaveLength(0)
    expect(t.me().energy).toBe(5)
  })

  it('does not follow the follow-up of a summon (a battle event)', () => {
    const t = setup(0, { energy: 0, policy: [{ unit: 'a', use: 'summon', when: [] }, { unit: 'b', use: 'buff', when: [] }, { unit: 'robin', use: 'basic', when: [] }] })
    sing(t)
    t.battle.run()
    expect(t.actions.some((a) => a.action === 'turret' && a.summon === 'a.turret' && a.expectedEnemiesHit > 0)).toBe(true)
    expect(added(t).length).toBe(0)
  })

  it('regenerates 2 energy after each ally attack, in Concerto or not (3 at E2)', () => {
    for (const [eidolon, per] of [[0, 2], [2, 3]] as const) {
      const t = setup(eidolon)
      use(t.battle, 'a', 'basic')
      expect(t.me().energy).toBe(per)
      sing(t)
      use(t.battle, 'b', 'basic')
      expect(t.me().energy).toBe(5 + per)
    }
  })

  it('E6: the raised CRIT DMG for the first 8 of them, reset by each Ultimate', () => {
    const t = setup(6)
    sing(t)
    for (let i = 0; i < 10; i++) use(t.battle, 'a', 'basic')
    expect(added(t).map((d) => Math.round(d.damage))).toEqual([...Array(8).fill(Math.round(HIT_UNIT_E6 * 1.296)), 648, 648])
    expect(t.q('e6_triggers_left')).toBe(0)
    const again = setup(6)
    sing(again)
    expect(again.q('e6_triggers_left')).toBe(8)
  })
})

describe('E2 SPD', () => {
  it('gives teammates and memosprites 16% SPD in Concerto, a later one too, and takes it back at the end', () => {
    const t = setup(2, { cycles: 2, policy: [{ unit: 'robin', use: 'basic', when: [] }, { unit: 'a', use: 'buff', when: [] }, { unit: 'b', use: 'buff', when: [] }] })
    sing(t)
    expect(t.battle.timeline.spd('a')).toBeCloseTo(90 * 1.16, 9)
    use(t.battle, 'a', 'memo')
    expect(t.battle.timeline.spd('a.sprite')).toBeCloseTo(50 * 1.16, 9)
    t.battle.run()
    expect(t.q('concerto')).toBe(false)
    expect(t.battle.timeline.spd('a')).toBeCloseTo(90, 9)
    expect(t.battle.timeline.spd('a.sprite')).toBeCloseTo(50, 9)
  })

  it('gives none below E2', () => {
    const t = setup(1)
    sing(t)
    expect(t.battle.timeline.spd('a')).toBe(90)
  })
})

describe('levels below the maximum (K15a)', () => {
  const at = (changes: Record<string, number>) => {
    const table = loadLevelTable('1309', 0)!
    const levels = maxLevels(table, 0)
    Object.assign(levels.abilities, changes)
    return new LevelView(table, levels, 0)
  }
  const injected = (t: Setup) => t.requests.filter((r) => r.attacker.characterId === 'ally').at(-1)!.injectedBuffs ?? []

  it('scales the multiples and injects the difference of each buff', () => {
    const t = setup(0, { levels: at({ basic: 1, skill: 1, ult: 1, talent: 1 }) })
    use(t.battle, 'robin', 'basic')
    expect(t.dealt[0]!.damage).toBeCloseTo(BASIC_UNIT * 0.5, 9)
    use(t.battle, 'robin', 'skill')
    sing(t)
    use(t.battle, 'a', 'basic')
    // Skill 25% against 50%, Talent 5% against 20%, Ultimate 15.2% and 50 against 22.8% and 200, Additional DMG 72% against 120%.
    const byStat = Object.fromEntries(injected(t).map((b) => [b.stat, b.value]))
    expect(byStat.DMG_PERCENT).toBeCloseTo(-0.25, 9)
    expect(byStat.CRIT_DMG).toBeCloseTo(-0.15, 9)
    expect(byStat.ATK).toBeCloseTo((0.152 - 0.228) * ROBIN_ATK - 150, 9)
    expect(byStat.UNCONVERTIBLE_ATK).toBeCloseTo((0.152 - 0.228) * ROBIN_ATK - 150, 9)
    expect(addedTotal(t)).toBeCloseTo(HIT_UNIT * 0.72, 9)
  })

  it('injects nothing at the maximum level', () => {
    const t = setup(0, { levels: at({}) })
    use(t.battle, 'robin', 'skill')
    sing(t)
    use(t.battle, 'a', 'basic')
    expect(injected(t)).toEqual([])
  })
})

describe('scalings', () => {
  it('follow the eidolons', () => {
    expect(robinScalings(2)).toEqual({ basic: 1, additional: 1.2 })
    expect(robinScalings(5)).toEqual({ basic: 1.1, additional: 1.296 })
  })
})

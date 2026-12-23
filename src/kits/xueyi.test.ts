import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { E4_BUFF, karmaFor, ultBonus, Xueyi, xueyiScalings } from './xueyi'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** An ally whose action `hit` takes `toughness` off every enemy in `calls` attack calls; `summon` does it as a summon's. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Quantum',
  maxEnergy: 100,
  create: (battle) => {
    const swing = (toughness: number, calls: number) => {
      for (let i = 0; i < calls; i++) battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness }] })
    }
    const act = (toughness: number, calls = 1) => () => battle.performAction('ally', 'basic', 'basic', () => swing(toughness, calls))
    return {
      actions: {
        hit: { kind: 'basic', canUse: () => true, use: act(30) },
        none: { kind: 'basic', canUse: () => true, use: act(0) },
        twice: { kind: 'basic', canUse: () => true, use: act(30, 2) },
        loose: { kind: 'basic', canUse: () => true, use: () => swing(30, 1) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, kit: Kit, eidolon = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: kit.characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
})

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  enemies?: number
  toughness?: number
  efficiency?: number
  levels?: LevelView
}

function setup(options: Options = {}) {
  const { eidolon = 0, enemies = 1, toughness = 1000, efficiency, levels, ...overrides } = options
  /** 1,000 damage per 100% on every ability. */
  const kernel: DamageKernel = {
    actionDamage() {
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 100 }] }, { ...ZERO_STATS, ...(efficiency !== undefined && { breakEfficiency: efficiency }) })
    },
  }
  const xy = member('xy', Xueyi, eidolon)
  if (levels) xy.levels = levels
  const battle = new Battle({
    members: [xy, member('ally', Ally)],
    policy: [],
    profile: { ...profile, toughness },
    enemyCount: enemies,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const attacks: EngineEvents['attackResolved'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const instance = battle.member('xy').instance
  const use = (name: string) => instance.actions[name]!.use()
  const ally = (name: string) => battle.member('ally').instance.actions[name]!.use()
  const ult = () => {
    battle.party.setEnergy('xy', 120)
    use('ultimate')
  }
  const q = (name: string) => instance.quantities![name]!() as number
  const karma = () => q('karma')
  /** Fill Karma to `n` with teammate actions (one each). */
  const fill = (n: number) => {
    for (let i = 0; i < n; i++) ally('hit')
  }
  const conditionals = (enemy = battle.primary) => instance.attackerState(enemy).characterConditionals!
  /** The conditionals each of her attacks of `ability` was priced with. */
  const priced = (ability: string) => {
    const seen: Record<string, unknown>[] = []
    battle.timeline.bus.on('damageDealt', (d) => d.ability === ability && seen.push(conditionals(d.enemy)))
    return seen
  }
  const of = (ability: string, attacker = 'xy') => dealt.filter((d) => d.ability === ability && d.attacker === attacker).reduce((sum, d) => sum + d.damage, 0)
  const fuas = () => actions.filter((a) => a.action === 'follow_up')
  const parts = (ability: string): readonly HitPart[] => attacks.filter((a) => a.attacker === 'xy' && a.ability === ability).at(-1)!.parts
  const left = (enemy = battle.primary) => battle.enemies.toughness(enemy)
  const energy = () => battle.party.get('xy').energy
  let serial = 100
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  return { battle, instance, use, ally, ult, karma, tally: () => q('karma_tally'), fill, conditionals, priced, of, fuas, parts, left, energy, turn, actions }
}

const locked = (major: [boolean, boolean, boolean]) => {
  const table = loadLevelTable('1214', 0)!
  const levels = maxLevels(table, 0)
  levels.majorTraces = major
  return new LevelView(table, levels, 0)
}

describe('Xueyi: values from the in-game text', () => {
  it('scalings by eidolon', () => {
    expect(xueyiScalings(0)).toEqual({ basic: 1, skillMain: 1.4, skillAdjacent: 0.7, ult: 2.5, ultPerUnit: 0.15, ultMax: 0.6, fua: 0.9 })
    expect(xueyiScalings(3)).toMatchObject({ basic: 1.1, skillMain: 1.54, skillAdjacent: 0.77, ult: 2.5, fua: 0.9 })
    expect(xueyiScalings(5)).toMatchObject({ ult: 2.7, ultPerUnit: 0.162, ultMax: 0.648, fua: 0.99 })
  })

  it('Karma for toughness: at least 1 up to 30, then rounded down', () => {
    expect([0, 1, 29, 30, 45, 59, 60, 120, 180].map(karmaFor)).toEqual([0, 1, 1, 1, 1, 1, 2, 4, 6])
  })

  it('the Ultimate bonus: none, one step up to 30, then unrounded, capped', () => {
    expect(ultBonus(0, 0.15, 0.6)).toBe(0)
    expect(ultBonus(10, 0.15, 0.6)).toBeCloseTo(0.15)
    expect(ultBonus(45, 0.15, 0.6)).toBeCloseTo(0.225)
    expect(ultBonus(90, 0.15, 0.6)).toBeCloseTo(0.45)
    expect(ultBonus(180, 0.15, 0.6)).toBeCloseTo(0.6)
  })
})

describe('Xueyi: Basic ATK, Skill, Ultimate', () => {
  it('Basic: 1000, +20 energy, +1 Skill Point, 30 toughness in 2 hits, 1 Karma', () => {
    const t = setup()
    t.use('basic')
    expect(t.of('BASIC')).toBeCloseTo(1000)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.left()).toBe(970)
    expect(t.karma()).toBe(1)
    expect(t.parts('BASIC')[0]!.toughnessHits).toEqual([0.4, 0.6])
  })

  it('Skill: blast, -1 point, +30 energy, 60 / 30 toughness, Karma from the whole attack', () => {
    const t = setup({ enemies: 5 })
    t.use('skill')
    expect(t.of('SKILL')).toBeCloseTo(1400 + 2 * 700)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(30)
    expect(t.battle.enemies.ids.reduce((sum, id) => sum + 1000 - t.left(id), 0)).toBe(120)
    expect(t.karma()).toBe(4)
  })

  it('Skill needs a Skill Point, the Ultimate 120 energy', () => {
    const t = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    expect(t.instance.actions.skill!.canUse()).toBe(false)
    t.battle.party.setEnergy('xy', 119)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    expect(() => t.use('ultimate')).toThrow(/needs 120 energy/)
  })

  it('Ultimate: 2500, +5 energy, 120 toughness whatever the weakness, 4 Karma, full bonus', () => {
    const t = setup({ weaknesses: ['Fire'] })
    const seen = t.priced('ULT')
    t.ult()
    expect(t.of('ULT')).toBeCloseTo(2500)
    expect(t.energy()).toBe(5)
    expect(t.left()).toBe(880)
    expect(t.karma()).toBe(4)
    expect(seen[0]!.toughnessReductionDmgBoost).toBeCloseTo(0.6)
    // Only that hit has it.
    expect(t.conditionals().toughnessReductionDmgBoost).toBe(0)
  })

  it('no toughness and no Karma from her Basic ATK on an enemy not weak to Quantum', () => {
    const t = setup({ weaknesses: ['Fire'] })
    t.use('basic')
    expect(t.left()).toBe(1000)
    expect(t.karma()).toBe(0)
  })

  it.each([
    [1000, 120, 0.6],
    [60, 60, 0.3],
    [45, 45, 0.225],
    [20, 20, 0.15],
  ])('Ultimate on %s toughness left takes %s: bonus %s', (toughness, _taken, bonus) => {
    const t = setup({ toughness })
    const seen = t.priced('ULT')
    t.ult()
    expect(seen[0]!.toughnessReductionDmgBoost).toBeCloseTo(bonus)
  })

  it('a broken enemy: no bonus, no Karma, and not at half toughness', () => {
    const t = setup({ toughness: 30 })
    t.use('basic')
    expect(t.battle.enemies.isBroken(t.battle.primary)).toBe(true)
    expect(t.karma()).toBe(1)
    const seen = t.priced('ULT')
    t.ult()
    expect(seen[0]).toMatchObject({ toughnessReductionDmgBoost: 0, enemyToughness50: false })
    t.use('basic')
    t.ally('hit')
    expect(t.karma()).toBe(1)
  })

  it('Weakness Break Efficiency counts in the bonus', () => {
    const t = setup({ toughness: 1000, efficiency: 0.5, levels: locked([false, false, false]) })
    const seen = t.priced('BASIC')
    t.use('basic')
    expect(t.left()).toBe(955)
    expect(seen).toHaveLength(1)
    const u = setup({ toughness: 75, efficiency: 0.5 })
    const ult = u.priced('ULT')
    u.ult()
    // 180 offered, 75 left: 2.5 steps.
    expect(ult[0]!.toughnessReductionDmgBoost).toBeCloseTo(0.375)
    const small = setup({ efficiency: -0.75 })
    const s = small.priced('ULT')
    small.ult()
    expect(s[0]!.toughnessReductionDmgBoost).toBeCloseTo(0.15)
  })

  it('Trace 2: at half the toughness or more, judged before the hit; off when locked', () => {
    const half = setup({ toughness: 240 })
    half.use('skill')
    half.use('skill')
    expect(half.left()).toBe(120)
    const seen = half.priced('ULT')
    half.ult()
    expect(seen[0]!.enemyToughness50).toBe(true)
    const under = setup({ toughness: 200 })
    under.use('skill')
    under.use('skill')
    const low = under.priced('ULT')
    under.ult()
    expect(low[0]!.enemyToughness50).toBe(false)
    expect(setup({ levels: locked([true, false, true]) }).conditionals().enemyToughness50).toBe(false)
  })

  it('Trace 1 and the Follow-Up hit count the kernel reads', () => {
    expect(setup().conditionals()).toMatchObject({ beToDmgBoost: true, fuaHits: 3 })
    expect(setup({ levels: locked([false, true, true]) }).conditionals().beToDmgBoost).toBe(false)
  })

  it('a lower Ultimate level lowers the bonus per step and its cap', () => {
    const table = loadLevelTable('1214', 0)!
    const levels = maxLevels(table, 0)
    levels.abilities.ult = 6
    const t = setup({ toughness: 60, levels: new LevelView(table, levels, 0) })
    const seen = t.priced('ULT')
    t.ult()
    expect(seen[0]!.toughnessReductionDmgBoost).toBeCloseTo(0.24)
    expect(t.of('ULT')).toBeCloseTo(2000)
  })
})

describe('Xueyi: Karma from teammates', () => {
  it('1 per action whatever it takes, on however many enemies or attack calls', () => {
    const t = setup({ enemies: 5 })
    t.ally('hit')
    expect(t.karma()).toBe(1)
    t.ally('twice')
    expect(t.karma()).toBe(2)
    t.ally('none')
    expect(t.karma()).toBe(2)
    t.ally('loose')
    expect(t.karma()).toBe(3)
  })

  it('a summon\'s action counts', () => {
    const t = setup()
    t.battle.performAction('ally', 'summon', 'followUp', () => {
      t.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0, toughness: 30 }] })
    })
    expect(t.karma()).toBe(1)
  })

  it('counts again after the toughness bar refills', () => {
    const t = setup({ toughness: 30 })
    t.ally('hit')
    expect(t.karma()).toBe(1)
    t.turn(t.battle.primary)
    expect(t.left()).toBe(30)
    t.ally('hit')
    expect(t.karma()).toBe(2)
  })

  it('none while she is downed', () => {
    const t = setup()
    t.battle.party.takeDamage('xy', 1e9, 'enemy1')
    t.ally('hit')
    expect(t.karma()).toBe(0)
  })
})

describe('Xueyi: Talent Follow-Up ATK', () => {
  it('at 8 Karma: after that action, 3 x 900 on random enemies, 15 toughness a hit, 6 energy, no Karma of its own', () => {
    const t = setup()
    t.fill(7)
    expect(t.fuas()).toHaveLength(0)
    const before = t.left()
    t.ally('hit')
    expect(t.fuas()).toHaveLength(1)
    expect(t.fuas()[0]).toMatchObject({ kind: 'followUp', followUp: true })
    expect(t.of('FUA')).toBeCloseTo(3 * 900)
    expect(before - t.left()).toBe(30 + 45)
    expect(t.parts('FUA')[0]).toMatchObject({ shape: 'bounce', hits: 3, toughness: 15, ignoresWeakness: false })
    expect(t.energy()).toBe(6)
    expect(t.karma()).toBe(0)
    expect(t.battle.skillPoints).toBe(3)
  })

  it('her own attack can fill it', () => {
    const t = setup()
    t.fill(7)
    t.use('basic')
    expect(t.fuas()).toHaveLength(1)
    expect(t.actions.map((a) => a.action).slice(-2)).toEqual(['basic', 'follow_up'])
  })

  it('Trace 3: the overflow is tallied and given back after the Follow-Up', () => {
    const t = setup({ enemies: 3 })
    t.fill(7)
    t.use('skill')
    expect(t.fuas()).toHaveLength(1)
    expect(t.karma()).toBe(3)
    expect(t.tally()).toBe(0)
    const none = setup({ enemies: 3, levels: locked([true, true, false]) })
    none.fill(7)
    none.use('skill')
    expect(none.karma()).toBe(0)
  })

  it('the tally holds at most 6, and is kept while she cannot act', () => {
    const t = setup()
    t.battle.party.setDeparted('xy', true)
    t.fill(20)
    expect(t.karma()).toBe(8)
    expect(t.tally()).toBe(6)
    expect(t.fuas()).toHaveLength(0)
    t.battle.party.setDeparted('xy', false)
    t.turn('ally')
    expect(t.fuas()).toHaveLength(1)
    expect(t.karma()).toBe(6)
    expect(t.tally()).toBe(0)
  })

  it('E6: full at 6, and a full tally sets off a second one at once', () => {
    const t = setup({ eidolon: 6 })
    t.fill(5)
    expect(t.fuas()).toHaveLength(0)
    t.fill(1)
    expect(t.fuas()).toHaveLength(1)
    t.battle.party.setDeparted('xy', true)
    t.fill(12)
    expect([t.karma(), t.tally()]).toEqual([6, 6])
    t.battle.party.setDeparted('xy', false)
    t.turn('ally')
    expect(t.fuas()).toHaveLength(3)
    expect([t.karma(), t.tally()]).toEqual([0, 0])
    expect(setup({ eidolon: 5 }).instance.quantities!.karma!()).toBe(0)
  })

  it('E2: ignores Weakness Types and heals 5% of Max HP; E1 does neither', () => {
    const t = setup({ eidolon: 2, weaknesses: ['Fire'] })
    t.battle.party.takeDamage('xy', 500, 'enemy1')
    const hp = () => t.battle.party.get('xy').hp
    // Fire allies only take toughness here, so fill from her Ultimate (4 each).
    t.ult()
    t.ult()
    expect(t.fuas()).toHaveLength(1)
    expect(t.parts('FUA')[0]!.ignoresWeakness).toBe(true)
    expect(hp()).toBeCloseTo(550)
    expect(t.left()).toBe(1000 - 240 - 45)
    const e1 = setup({ eidolon: 1 })
    e1.battle.party.takeDamage('xy', 500, 'enemy1')
    e1.fill(8)
    expect(e1.parts('FUA')[0]!.ignoresWeakness).toBe(false)
    expect(e1.battle.party.get('xy').hp).toBeCloseTo(500)
  })

  it('E4: Break Effect from the Ultimate\'s own hit, for 2 of her turns', () => {
    const t = setup({ eidolon: 4 })
    const seen = t.priced('ULT')
    expect(t.conditionals().e4BeBuff).toBe(false)
    t.ult()
    expect(seen[0]!.e4BeBuff).toBe(true)
    t.turn('xy')
    expect(t.conditionals().e4BeBuff).toBe(true)
    t.turn('xy')
    expect(t.conditionals().e4BeBuff).toBe(false)
    expect(t.battle.timeline.modifiers.has('xy', `${E4_BUFF}:xy`)).toBe(false)
    const e3 = setup({ eidolon: 3 })
    e3.ult()
    expect(e3.conditionals().e4BeBuff).toBe(false)
    expect(e3.battle.timeline.modifiers.has('xy', `${E4_BUFF}:xy`)).toBe(false)
  })

  it('gives teammates nothing', () => {
    expect(setup({ eidolon: 6 }).instance.teammateState(setup().battle.member('ally'), 'enemy1')).toEqual({})
  })
})

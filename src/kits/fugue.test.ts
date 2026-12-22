import { describe, expect, it } from 'vitest'
import type { Battle, HitPart, MemberSetup } from '../battle/battle'
import { isDefDownState } from '../equipment/defDownStates'
import { battleOf, noBuild, noCone } from '../equipment/setTestKit'
import { loadEnemyProfile } from '../enemy/profile'
import type { EngineEvents } from '../engine'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { DEF_DOWN, FOXIAN_PRAYER, Fugue, TORRID_SCORCH, TRACE_BE } from './fugue'
import type { Kit } from './kit'

const generic = loadEnemyProfile('generic-moc')

interface AllyOptions {
  element?: Kit['element']
  parts?: (battle: Battle) => HitPart[]
}

const single = (toughness = 30): HitPart => ({ shape: 'single', scaling: 1, hit: 0, toughness })

/** An ally with a Basic ATK whose parts the test chooses. */
const ally = (options: AllyOptions = {}): Kit => ({
  characterId: 'ally',
  path: 'Hunt',
  element: options.element ?? 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: options.parts?.(battle) ?? [single()] })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, kit: Kit, characterId: string, eidolon: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  equipment: { lightCone: noCone, sets: [] },
  ...(levels && { levels }),
})

interface Options {
  eidolon?: number
  levels?: LevelView
  enemyCount?: number
  toughness?: number
  weaknesses?: 'all' | Kit['element'][]
  /** Fugue's Break Effect as the kernel reports it. */
  be?: number
  a?: AllyOptions
  techniques?: boolean
}

function setup(o: Options = {}) {
  let be = o.be ?? 1
  const requests: DamageRequest[] = []
  const hit = [{ damage: 1000, scaling: 1 }]
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      return fakeResult(
        { BASIC: hit, ULT: hit, BREAK: [{ damage: 5000 }], ...(request.superBreak && { SUPER_BREAK: [{ damage: 3000 }] }) },
        { ...ZERO_STATS, BE: be },
      )
    },
  }
  const members = [
    member('fugue', Fugue, '1225', o.eidolon ?? 0, o.levels),
    member('a', ally(o.a), 'a', 0),
    member('b', ally(), 'b', 0),
  ]
  const battle = battleOf(members, [], kernel, {
    enemyCount: o.enemyCount ?? 1,
    weaknesses: o.weaknesses ?? 'all',
    profile: { ...generic, toughness: o.toughness ?? 100_000 },
    start: { energy: 0, skillPoints: 3, techniques: o.techniques ?? false },
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const fugue = battle.member('fugue').instance
  const enemy = battle.primary
  const act = (who: string, what = 'basic', target?: string) => battle.member(who).instance.actions[what]!.use(target)
  const skill = (target: string) => {
    battle.gainSkillPoints(1)
    act('fugue', 'skill', target)
  }
  const ult = () => {
    battle.party.setEnergy('fugue', 130)
    act('fugue', 'ultimate')
  }
  const state = (who: string, on = enemy) => fugue.teammateState(battle.member(who), on)
  const cond = (who: string, on = enemy) => state(who, on).characterConditionals!
  const own = (on = enemy) => fugue.attackerState(on).characterConditionals!
  const energy = () => battle.party.get('fugue').energy
  const q = (name: string) => fugue.quantities![name]!()
  const mod = (unit: string, id: string) => battle.timeline.modifiers.get(unit, `${id}:fugue`)
  const defDown = (on = enemy) => mod(on, DEF_DOWN)
  /** One turn of `unit`: the countdowns at its start and end. */
  const turn = (unit: string, serial: number, phase: 'turnStart' | 'turnEnd') =>
    battle.timeline.modifiers.tick({ unit, serial, index: serial, at: 0, cycle: 1 }, phase)
  /** Damage events of `attacker`, by ability. */
  const of = (attacker: string, ability: string) => dealt.filter((d) => d.attacker === attacker && d.ability === ability)
  return { battle, fugue, enemy, requests, dealt, actions, act, skill, ult, state, cond, own, energy, q, mod, defDown, turn, of, setBe: (v: number) => (be = v) }
}

const injected = (list: InjectedBuff[] | undefined, stat: string) => (list ?? []).filter((x) => x.stat === stat).map((x) => x.value)

const toughnessTaken = (t: ReturnType<typeof setup>, on = t.enemy) => t.battle.enemies.maxToughness(on) - t.battle.enemies.toughness(on)

describe('Basic ATK', () => {
  it('outside Torrid Scorch: one target, 100% (110% at E3), 30 toughness, +20 energy, +1 Skill Point', () => {
    for (const [eidolon, scaling] of [[0, 1], [3, 1.1]] as const) {
      const t = setup({ eidolon, enemyCount: 3 })
      t.act('fugue')
      expect(t.of('fugue', 'BASIC').map((d) => d.scaling)).toEqual([scaling])
      expect(t.energy()).toBe(20)
      expect(t.battle.skillPoints).toBe(4)
      expect(toughnessTaken(t)).toBe(30)
    }
  })

  it('in Torrid Scorch is a Blast: 100% and 50% (110% and 55%), 30 and 15 toughness', () => {
    for (const [eidolon, main, side] of [[0, 1, 0.5], [3, 1.1, 0.55]] as const) {
      const t = setup({ eidolon, enemyCount: 3 })
      t.skill('a')
      t.act('fugue')
      const hits = t.of('fugue', 'BASIC')
      expect(hits.map((d) => d.scaling).sort()).toEqual([side, side, main])
      expect(t.battle.enemies.ids.map((id) => toughnessTaken(t, id)).sort()).toEqual([15, 15, 30])
    }
  })
})

describe('Skill, Torrid Scorch and Foxian Prayer', () => {
  it('costs 1 Skill Point, gives 30 energy and the Prayer to the one target; the first Skill refunds a point', () => {
    const t = setup()
    t.act('fugue', 'skill', 'a')
    expect(t.battle.skillPoints).toBe(3)
    expect(t.energy()).toBe(30)
    expect(t.cond('a').foxianPrayer).toBe(true)
    expect(t.cond('b').foxianPrayer).toBe(false)
    expect(t.own().foxianPrayer).toBe(false)
    expect(t.own().torridScorch).toBe(true)
    t.act('fugue', 'skill', 'a')
    expect(t.battle.skillPoints).toBe(2)
  })

  it('lasts 3 turns, counted at the start of her turns, and the Prayer ends with it', () => {
    const t = setup()
    t.skill('a')
    for (const [serial, left] of [[1, 2], [2, 1]] as const) {
      t.turn('fugue', serial, 'turnEnd')
      t.turn('a', serial, 'turnStart')
      t.turn('a', serial, 'turnEnd')
      t.turn('fugue', serial, 'turnStart')
      expect(t.q('torrid_turns_left')).toBe(left)
      expect(t.cond('a').foxianPrayer).toBe(true)
    }
    t.turn('fugue', 3, 'turnStart')
    expect(t.q('torrid_scorch')).toBe(false)
    expect(t.cond('a').foxianPrayer).toBe(false)
    expect(t.mod('a', FOXIAN_PRAYER)).toBeUndefined()
    expect(t.q('has_foxian_prayer')).toBe(false)
  })

  it('moves to the most recent target, and can be herself', () => {
    const t = setup()
    t.skill('a')
    t.skill('b')
    expect(t.cond('a').foxianPrayer).toBe(false)
    expect(t.mod('a', FOXIAN_PRAYER)).toBeUndefined()
    expect(t.cond('b').foxianPrayer).toBe(true)
    t.skill('fugue')
    expect(t.own().foxianPrayer).toBe(true)
    expect(t.cond('b').foxianPrayer).toBe(false)
  })

  it('needs a target', () => {
    const t = setup()
    expect(() => t.act('fugue', 'skill')).toThrow('needs a target')
  })

  it('ends when she is downed, and the holder loses it when downed', () => {
    const t = setup()
    t.skill('a')
    t.battle.party.takeDamage('a', 1e12, t.enemy)
    expect(t.q('has_foxian_prayer')).toBe(false)
    const u = setup()
    u.skill('a')
    u.battle.party.takeDamage('fugue', 1e12, u.enemy)
    expect(u.mod('fugue', TORRID_SCORCH)).toBeUndefined()
    expect(u.mod('a', FOXIAN_PRAYER)).toBeUndefined()
    expect(u.cond('a').foxianPrayer).toBe(false)
  })

  it('refuses an ally not weak to by its element (the 50% reduction is not modelled), but not herself', () => {
    const t = setup({ weaknesses: ['Ice'] })
    expect(() => t.act('fugue', 'skill', 'a')).toThrow('not modelled')
    expect(() => t.act('fugue', 'skill', 'fugue')).not.toThrow()
    const weak = setup({ weaknesses: ['Fire'] })
    expect(() => weak.act('fugue', 'skill', 'a')).not.toThrow()
    const e6 = setup({ eidolon: 6, weaknesses: ['Ice'] })
    expect(() => e6.act('fugue', 'skill', 'fugue')).toThrow('not modelled')
  })

  it('on herself removes half the toughness from an enemy not weak to Fire', () => {
    const t = setup({ weaknesses: ['Ice'], enemyCount: 3 })
    t.act('fugue')
    expect(toughnessTaken(t)).toBe(0)
    t.skill('fugue')
    t.act('fugue')
    const taken = t.battle.enemies.ids.map((id) => toughnessTaken(t, id)).filter((v) => v > 0).sort((x, y) => x - y)
    expect(taken).toEqual([7.5, 7.5, 15])
  })
})

describe('DEF reduction', () => {
  it('follows an attack by the holder, on the enemies it reached, not by anyone else', () => {
    const t = setup({ enemyCount: 3 })
    t.skill('a')
    t.act('b')
    expect(t.defDown()).toBeUndefined()
    t.act('a')
    expect(t.defDown()).toMatchObject({ debuff: true, turnsLeft: 2, chance: 1 })
    expect(isDefDownState(t.defDown()!)).toBe(true)
    expect(t.battle.enemies.ids.filter((id) => t.defDown(id) !== undefined)).toEqual([t.enemy])
    expect(t.cond('b').defReduction).toBe(true)
    expect(t.own().defReduction).toBe(true)
    expect(t.actions.at(-1)!.debuffed).toEqual([t.enemy])
  })

  it('lasts 2 turns of the enemy, counted at their end', () => {
    const t = setup()
    t.skill('a')
    t.act('a')
    t.turn(t.enemy, 1, 'turnStart')
    expect(t.defDown()!.turnsLeft).toBe(2)
    t.turn(t.enemy, 1, 'turnEnd')
    expect(t.defDown()!.turnsLeft).toBe(1)
    t.turn(t.enemy, 2, 'turnEnd')
    expect(t.defDown()).toBeUndefined()
  })

  it('reaches every enemy of a blast, AoE or bounce, a bounce at its chance, and skips Additional DMG', () => {
    const chances = (parts: HitPart[]) => {
      const t = setup({ enemyCount: 3, a: { parts: () => parts } })
      t.skill('a')
      t.act('a')
      return t.battle.enemies.ids.map((id) => t.defDown(id)?.chance ?? 0).sort((x, y) => x - y)
    }
    expect(chances([{ shape: 'aoe', scaling: 1, hit: 0 }])).toEqual([1, 1, 1])
    expect(chances([{ shape: 'blast', scaling: 1, adjacent: 0, hit: 0 }])).toEqual([0, 0, 1])
    expect(chances([{ shape: 'blast', scaling: 1, adjacent: 0.5, hit: 0 }]).filter((c) => c === 1).length).toBeGreaterThan(1)
    const bounce = chances([{ shape: 'bounce', scaling: 1, hits: 2, hit: 0 }])
    for (const c of bounce) expect(c).toBeCloseTo(1 - (2 / 3) ** 2)
    expect(chances([{ shape: 'aoe', scaling: 1, hit: 0, additional: true }])).toEqual([0, 0, 0])
    // Random single hits: one part per possible target, the chances of one group adding within a hit.
    const random = (target: string, group?: string): HitPart =>
      ({ shape: 'single', scaling: 1, hit: 0, target, random: { hits: 2, chance: 1 / 4, ...(group && { group }) } })
    const same = chances([random('enemy1'), random('enemy1'), random('enemy2')])
    expect(same[2]).toBeCloseTo(1 - (1 / 2) ** 2)
    expect(same[1]).toBeCloseTo(1 - (3 / 4) ** 2)
    expect(chances([random('enemy1', 'x'), random('enemy1', 'y')])[2]).toBeCloseTo(1 - (3 / 4) ** 4)
  })

  it('is on the enemy before her own attack is priced', () => {
    const t = setup({ enemyCount: 3 })
    t.skill('fugue')
    let seen: boolean | undefined
    t.battle.timeline.bus.on('damageDealt', (d) => (seen ??= t.defDown(d.enemy) !== undefined))
    t.ult()
    expect(seen).toBe(true)
  })

  it('counts a memosprite of the holder only at E6', () => {
    for (const [eidolon, applies] of [[0, false], [6, true]] as const) {
      const t = setup({ eidolon })
      t.skill('a')
      // A memosprite's action: the actor is owned by the holder.
      t.battle.addMemosprite({ id: 'sprite', owner: 'a', name: 'sprite', maxHp: 100, baseAggro: 100, takeTurn: () => {} })
      t.battle.performAction('sprite', 'memo', 'skill', () => {
        t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [single()] })
      })
      expect(t.defDown() !== undefined).toBe(applies)
    }
  })
})

describe('Ultimate', () => {
  it('hits every enemy for 200% (220% at E5), 60 toughness whatever the weakness, +5 energy, breaks as Fire', () => {
    for (const [eidolon, scaling] of [[0, 2], [5, 2.2]] as const) {
      const t = setup({ eidolon, enemyCount: 3, weaknesses: ['Ice'] })
      t.ult()
      expect(t.of('fugue', 'ULT').map((d) => d.scaling)).toEqual([scaling, scaling, scaling])
      expect(t.energy()).toBe(5)
      for (const id of t.battle.enemies.ids) expect(toughnessTaken(t, id)).toBeCloseTo(60)
    }
  })

  it('counts the hits after the breaking one for Super Break (60/10/10/10/10)', () => {
    const t = setup({ toughness: 30 })
    t.ult()
    // The first hit (36) breaks; the other four (6 each) are on a broken enemy: 24 toughness = 0.8 units of 3000.
    expect(t.of('fugue', 'SUPER_BREAK')[0]!.damage).toBeCloseTo(2400)
  })

  it('E2: after it, all allies advance 24%', () => {
    for (const [eidolon, advance] of [[0, 0], [2, 0.24]] as const) {
      const t = setup({ eidolon })
      const moved: string[] = []
      t.battle.timeline.bus.on('gaugeChanged', (g) => g.cause === 'advance' && moved.push(g.unit))
      t.ult()
      expect(moved.sort()).toEqual(advance > 0 ? ['a', 'b', 'fugue'] : [])
      if (advance > 0) expect(t.battle.timeline.gauge('a')).toBeCloseTo(10_000 * (1 - advance))
    }
  })
})

describe('Super Break DMG', () => {
  it('turns toughness taken from a broken enemy into 100% (110% at E5) Super Break, for every ally', () => {
    for (const [eidolon, damage] of [[0, 3000], [5, 3300]] as const) {
      const t = setup({ eidolon, toughness: 30 })
      t.act('a')
      expect(t.of('a', 'SUPER_BREAK')).toEqual([])
      t.act('b')
      t.act('fugue')
      expect(t.of('b', 'SUPER_BREAK')[0]!.damage).toBeCloseTo(damage)
      expect(t.of('fugue', 'SUPER_BREAK')[0]!.damage).toBeCloseTo(damage)
    }
  })

  it('stops when she is downed', () => {
    const t = setup({ toughness: 30 })
    t.act('a')
    t.battle.party.takeDamage('fugue', 1e12, t.enemy)
    t.act('b')
    expect(t.of('b', 'SUPER_BREAK')).toEqual([])
  })

  it('gives none to a summon', () => {
    const t = setup({ toughness: 30 })
    t.act('a')
    t.battle.addSummon({ id: 'lord', owner: 'a', baseSpd: 60, takeTurn: () => {} })
    t.battle.performAction('lord', 'lord', 'followUp', () => {
      t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [single()] })
    })
    expect(t.of('a', 'SUPER_BREAK')).toEqual([])
  })
})

describe('Weakness Break traces and E2', () => {
  it('B1: delays the broken enemy 15% more', () => {
    const delays = (levels?: LevelView) => {
      const t = setup({ toughness: 30, ...(levels && { levels }) })
      const before = t.battle.timeline.gauge(t.enemy)
      t.act('a')
      return (t.battle.timeline.gauge(t.enemy) - before) / 10_000
    }
    expect(delays()).toBeCloseTo(0.25 + 0.15)
    expect(delays(locked(1))).toBeCloseTo(0.25)
  })

  it('B3: teammates get a stack on each break, at most 2, renewed together, 2 turns of each holder', () => {
    const t = setup({ toughness: 30 })
    t.act('a')
    expect(t.cond('a').weaknessBreakBeStacks).toBe(1)
    expect(t.cond('b').weaknessBreakBeStacks).toBe(1)
    expect(t.mod('fugue', TRACE_BE)).toBeUndefined()
    t.turn('a', 1, 'turnEnd')
    expect(t.mod('a', TRACE_BE)!.turnsLeft).toBe(1)
    for (const serial of [2, 3]) {
      t.turn(t.enemy, serial, 'turnEnd')
      t.battle.timeline.bus.emit('weaknessBreaking', { enemy: t.enemy, attacker: 'a' })
      t.battle.timeline.bus.emit('weaknessBroken', { enemy: t.enemy, attacker: 'a', element: 'Fire', at: 0, cycle: 1 })
      expect(t.cond('a').weaknessBreakBeStacks).toBe(2)
      expect(t.mod('a', TRACE_BE)!.turnsLeft).toBe(2)
    }
    t.turn('a', 4, 'turnStart')
    t.turn('a', 4, 'turnEnd')
    t.turn('a', 5, 'turnEnd')
    expect(t.cond('a').weaknessBreakBeStacks).toBe(0)
    expect(t.cond('b').weaknessBreakBeStacks).toBe(2)
  })

  it('B3: the higher tier from 220% Break Effect, for every stack at the latest break', () => {
    const t = setup({ toughness: 30, be: 2.19 })
    const broke = () => t.battle.timeline.bus.emit('weaknessBreaking', { enemy: t.enemy, attacker: 'a' })
    t.act('a')
    expect(t.cond('a').be220Buff).toBe(false)
    t.setBe(2.2)
    // The battle caches the kernel's answer by request; a debuff changes the request.
    t.skill('b')
    t.act('b')
    broke()
    expect([t.cond('a').weaknessBreakBeStacks, t.cond('a').be220Buff]).toEqual([2, true])
    t.setBe(1)
    for (const serial of [1, 2]) t.turn(t.enemy, serial, 'turnEnd')
    broke()
    expect(t.cond('a').be220Buff).toBe(false)
  })

  it('B3 locked: no stacks', () => {
    const t = setup({ toughness: 30, levels: locked(3) })
    t.act('a')
    expect(t.cond('a').weaknessBreakBeStacks).toBe(0)
  })

  it('E2: 3 energy on a break', () => {
    for (const [eidolon, energy] of [[0, 0], [2, 3]] as const) {
      const t = setup({ eidolon, toughness: 30 })
      t.act('a')
      expect(t.energy()).toBeCloseTo(energy)
    }
  })

  it('B2 locked: no Skill Point back, and Fribbels\' 30% Break Effect taken off', () => {
    const t = setup({ levels: locked(2) })
    t.act('fugue', 'skill', 'a')
    expect(t.battle.skillPoints).toBe(2)
    expect(injected(t.fugue.attackerState(t.enemy).injectedBuffs, 'BREAK_EFFECT')).toEqual([-0.3])
    expect(injected(setup().fugue.attackerState('enemy1').injectedBuffs, 'BREAK_EFFECT')).toEqual([])
  })
})

describe('eidolon switches', () => {
  it('E4 Break DMG is for holders from E4', () => {
    for (const [eidolon, on] of [[3, false], [4, true]] as const) {
      const t = setup({ eidolon })
      t.skill('a')
      expect(t.cond('a').e4BreakDmg).toBe(on)
      expect(t.cond('b').e4BreakDmg).toBe(false)
      t.skill('fugue')
      expect(t.own().e4BreakDmg).toBe(on)
    }
  })

  it('E6: all allies hold the Prayer while in Torrid Scorch, and only then; her own Break Efficiency', () => {
    const t = setup({ eidolon: 6 })
    expect(t.cond('b').foxianPrayer).toBe(false)
    expect(t.own().e6BreakEfficiency).toBe(true)
    t.skill('a')
    expect([t.cond('a').foxianPrayer, t.cond('b').foxianPrayer, t.own().foxianPrayer]).toEqual([true, true, true])
    t.act('b')
    expect(t.defDown()).toBeDefined()
    for (const serial of [1, 2, 3]) t.turn('fugue', serial, 'turnStart')
    expect(t.cond('b').foxianPrayer).toBe(false)
    expect(setup({ eidolon: 5 }).own().e6BreakEfficiency).toBe(false)
  })

  it('keeps Fribbels\' own Super Break switch off', () => {
    const t = setup()
    expect(t.cond('a').superBreakDmg).toBe(false)
    expect(t.own().superBreakDmg).toBe(false)
  })
})

describe('Technique', () => {
  it('advances her 40% and reduces every enemy\'s DEF for 2 turns, only with techniques on', () => {
    for (const techniques of [true, false]) {
      const t = setup({ enemyCount: 3, techniques })
      t.fugue.onBattleStart!({ techniques })
      expect(t.battle.enemies.ids.map((id) => t.defDown(id)?.turnsLeft)).toEqual(techniques ? [2, 2, 2] : [undefined, undefined, undefined])
      expect(t.battle.timeline.gauge('fugue')).toBeCloseTo(techniques ? 6000 : 10_000)
    }
  })
})

describe('ability levels (K15a)', () => {
  it('scales multiples and injects the Prayer and DEF differences', () => {
    const t = setup({ toughness: 30, levels: view({ abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } }) })
    t.skill('a')
    t.act('a')
    expect(injected(t.state('a').injectedBuffs, 'BREAK_EFFECT')[0]).toBeCloseTo(0.15 - 0.3)
    expect(injected(t.state('a').injectedBuffs, 'DEF_PEN')[0]).toBeCloseTo(0.08 - 0.18)
    expect(injected(t.state('b').injectedBuffs, 'BREAK_EFFECT')).toEqual([])
    t.act('b')
    expect(t.of('b', 'SUPER_BREAK')[0]!.damage).toBeCloseTo(1500)
    t.act('fugue')
    expect(t.of('fugue', 'BASIC')[0]!.scaling).toBeCloseTo(0.5)
    t.ult()
    expect(t.of('fugue', 'ULT')[0]!.scaling).toBeCloseTo(1)
  })
})

const table = loadLevelTable('1225', 0)!
function view(change: { abilities?: MemberLevels['abilities'], majorTraces?: boolean[] }): LevelView {
  return new LevelView(table, { ...maxLevels(table, 0), ...change }, 0)
}
/** Everything at maximum but one major trace. */
function locked(n: 1 | 2 | 3): LevelView {
  return view({ majorTraces: [1, 2, 3].map((i) => i !== n) })
}

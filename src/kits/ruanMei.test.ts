import { describe, expect, it } from 'vitest'
import type { Battle, MemberSetup } from '../battle/battle'
import { onSummonTurn } from '../battle/testing'
import { battleOf, noBuild, noCone } from '../equipment/setTestKit'
import { loadEnemyProfile } from '../enemy/profile'
import type { EngineEvents } from '../engine'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable } from '../levels/levels'
import type { Kit } from './kit'
import { E4_MODIFIER, OVERTONE, RuanMei, ruanMeiTraceDmg, SPD_BUFF, ZONE } from './ruanMei'

const generic = loadEnemyProfile('generic-moc')

/** An ally whose Basic ATK is one hit of 30 toughness. */
const ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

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
  be?: number
  toughness?: number
  enemyCount?: number
}

function setup(o: Options = {}) {
  const hit = [{ damage: 1000, scaling: 1 }]
  const kernel: DamageKernel = {
    actionDamage(request: DamageRequest) {
      const e4 = request.attacker.characterConditionals?.e4BeBuff === true
      return fakeResult({ BASIC: hit, BREAK: [{ damage: 5000 }] }, { ...ZERO_STATS, BE: (o.be ?? 1) + (e4 ? 1 : 0) })
    },
  }
  const members = [member('rm', RuanMei, '1303', o.eidolon ?? 0, o.levels), member('a', ally, 'a', 0), member('b', ally, 'b', 0)]
  const battle: Battle = battleOf(members, [], kernel, {
    enemyCount: o.enemyCount ?? 1,
    profile: { ...generic, toughness: o.toughness ?? 100_000 },
    start: { energy: 0, skillPoints: 3, techniques: false },
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const rm = battle.member('rm').instance
  const enemy = battle.primary
  const act = (who: string, what = 'basic') => battle.member(who).instance.actions[what]!.use()
  const ult = () => {
    battle.party.setEnergy('rm', 130)
    act('rm', 'ultimate')
  }
  const skill = () => {
    battle.gainSkillPoints(1)
    act('rm', 'skill')
  }
  const start = (techniques = false) => rm.onBattleStart!({ techniques })
  const state = (who = 'a', on = enemy) => rm.teammateState(battle.member(who), on)
  const cond = (who = 'a', on = enemy) => state(who, on).characterConditionals!
  const own = (on = enemy) => rm.attackerState(on).characterConditionals!
  const energy = () => battle.party.get('rm').energy
  const mod = (id: string, unit = 'rm') => battle.timeline.modifiers.get(unit, id)
  const tickInfo = (unit: string, serial: number) => ({ unit, serial, index: serial, at: 0, cycle: 1 })
  /** The start or end of one turn of `unit`, as the timeline ticks durations. */
  const tick = (unit: string, serial: number, phase: 'turnStart' | 'turnEnd') => battle.timeline.modifiers.tick(tickInfo(unit, serial), phase)
  /** The `turnStart` event, which refills an enemy's bar. */
  const turnStart = (unit: string, serial = 1) => battle.timeline.bus.emit('turnStart', tickInfo(unit, serial))
  /** The rest of the enemy's turn after `turnStart`. */
  const enemyActs = (serial = 1) => battle.enemies.takeTurn(tickInfo(enemy, serial))
  const of = (ability: string, attacker = 'rm') => dealt.filter((d) => d.attacker === attacker && d.ability === ability)
  return { battle, rm, enemy, dealt, actions, act, ult, skill, start, state, cond, own, energy, mod, tick, turnStart, enemyActs, of }
}

const value = (list: InjectedBuff[] | undefined, stat: string) => (list ?? []).filter((x) => x.stat === stat).reduce((s, x) => s + x.value, 0)

describe('Basic ATK', () => {
  it('100% (110% at E5), 30 toughness, +20 energy, +1 Skill Point', () => {
    for (const [eidolon, scaling] of [[0, 1], [4, 1], [5, 1.1]] as const) {
      const t = setup({ eidolon })
      t.act('rm')
      expect(t.of('BASIC').map((d) => d.scaling)).toEqual([scaling])
      expect(t.energy()).toBe(20)
      expect(t.battle.skillPoints).toBe(4)
      expect(t.battle.enemies.maxToughness(t.enemy) - t.battle.enemies.toughness(t.enemy)).toBe(30)
    }
  })
})

describe('Skill and Overtone', () => {
  it('costs 1 Skill Point, gives 30 energy, and switches the team buff on', () => {
    const t = setup()
    expect(t.cond().skillOvertoneBuff).toBe(false)
    expect(t.own().skillOvertoneBuff).toBe(false)
    t.act('rm', 'skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(30)
    expect(t.cond().skillOvertoneBuff).toBe(true)
    expect(t.own().skillOvertoneBuff).toBe(true)
  })

  it('lasts 3 turns, counted at the start of her turns only', () => {
    const t = setup()
    t.skill()
    t.tick('rm', 1, 'turnEnd')
    t.tick('a', 2, 'turnStart')
    expect(t.mod(OVERTONE)!.turnsLeft).toBe(3)
    t.tick('rm', 3, 'turnStart')
    expect(t.mod(OVERTONE)!.turnsLeft).toBe(2)
    t.tick('rm', 4, 'turnStart')
    expect(t.cond().skillOvertoneBuff).toBe(true)
    t.tick('rm', 5, 'turnStart')
    expect(t.cond().skillOvertoneBuff).toBe(false)
  })

  it('the trace gives 6% per 10% of Break Effect over 120%, at most 36%, only while Overtone is up', () => {
    expect([1.2, 1.29, 1.3, 1.55, 1.8, 3].map(ruanMeiTraceDmg).map((v) => Math.round(v * 100))).toEqual([0, 0, 6, 18, 36, 36])
    const t = setup({ be: 1.55 })
    t.start()
    expect(t.cond().teamDmgBuff).toBe(0)
    // Fribbels adds 18% to her own DMG regardless: taken back without Overtone.
    expect(value(t.rm.attackerState(t.enemy).injectedBuffs, 'DMG_PERCENT')).toBeCloseTo(-0.18)
    t.skill()
    expect(t.cond().teamDmgBuff).toBeCloseTo(0.18)
    expect(value(t.rm.attackerState(t.enemy).injectedBuffs, 'DMG_PERCENT')).toBeCloseTo(0)
  })

  it('a locked B3 trace gives the team nothing and cancels her own', () => {
    const table = loadLevelTable('1303', 0)!
    const levels = new LevelView(table, {
      abilities: { basic: 6, skill: 10, ult: 10, talent: 10 },
      majorTraces: [false, false, false],
      minorTraces: table.minor_traces.map(() => true),
      source: 'scenario',
      abilityVersion: 0,
    }, 0)
    const t = setup({ be: 1.8, levels })
    t.skill()
    expect(t.cond().teamDmgBuff).toBe(0)
    expect(t.cond().teamBEBuff).toBe(false)
    expect(value(t.rm.attackerState(t.enemy).injectedBuffs, 'DMG_PERCENT')).toBeCloseTo(-0.36)
    t.turnStart('rm')
    expect(t.energy()).toBe(30)
  })
})

describe('Ultimate and Zone', () => {
  it('costs 130 energy, gives 5 back, switches the RES PEN on', () => {
    const t = setup()
    expect(t.rm.actions.ultimate!.canUse()).toBe(false)
    expect(t.cond().ultFieldActive).toBe(false)
    t.ult()
    expect(t.energy()).toBe(5)
    expect(t.cond().ultFieldActive).toBe(true)
    expect(t.own().ultFieldActive).toBe(true)
  })

  it('lasts 2 turns (3 at E6), counted at the start of her turns', () => {
    for (const [eidolon, turns] of [[0, 2], [6, 3]] as const) {
      const t = setup({ eidolon })
      t.ult()
      t.tick('rm', 1, 'turnEnd')
      for (let i = 1; i < turns; i++) {
        t.tick('rm', 1 + i, 'turnStart')
        expect(t.cond().ultFieldActive, `E${eidolon} turn ${i}`).toBe(true)
      }
      expect(t.mod(ZONE)!.turnsLeft).toBe(1)
      t.tick('rm', 1 + turns, 'turnStart')
      expect(t.cond().ultFieldActive).toBe(false)
    }
  })
})

describe('Talent', () => {
  it('gives teammates SPD +10% (10.4% at E3), not herself', () => {
    for (const [eidolon, pct] of [[0, 0.1], [3, 0.104]] as const) {
      const t = setup({ eidolon })
      t.start()
      expect(t.mod(SPD_BUFF, 'a')!.spdPct).toBeCloseTo(pct)
      expect(t.mod(SPD_BUFF, 'b')!.spdPct).toBeCloseTo(pct)
      expect(t.mod(SPD_BUFF)).toBeUndefined()
      expect(t.cond().teamSpdBuff).toBe(true)
    }
  })

  it('deals 120% (132%, 320%, 332%) of her Break DMG when an ally or she breaks a Weakness', () => {
    for (const [eidolon, multiple] of [[0, 1.2], [3, 1.32], [6, 3.32]] as const) {
      for (const who of ['a', 'rm']) {
        const t = setup({ eidolon, toughness: 30 })
        t.act(who)
        const talent = t.of('BREAK').filter((d) => d.damage !== 5000)
        expect(talent.map((d) => d.damage), `E${eidolon} ${who}`).toEqual([5000 * multiple])
      }
    }
  })

  it('a summon\'s break gives nothing', () => {
    const t = setup({ toughness: 30 })
    onSummonTurn(t.battle, 'a', () => {
      t.battle.performAction('a', 'x', 'followUp', () => {
        t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
      })
    })
    expect(t.battle.enemies.isBroken(t.enemy)).toBe(true)
    expect(t.of('BREAK')).toEqual([])
  })
})

describe('Thanatoplum Rebloom', () => {
  it('deals 50% (54% at E3) of her Break DMG when a broken enemy recovers, once, while it is still broken', () => {
    for (const [eidolon, multiple] of [[0, 0.5], [3, 0.54]] as const) {
      const t = setup({ eidolon, toughness: 30 })
      t.ult()
      t.act('a')
      expect(t.battle.enemies.isBroken(t.enemy)).toBe(true)
      const before = t.of('BREAK').length
      let brokenWhenDealt: boolean | undefined
      t.battle.timeline.bus.on('damageDealt', () => (brokenWhenDealt = t.battle.enemies.isBroken(t.enemy)))
      t.turnStart(t.enemy)
      expect(t.of('BREAK').slice(before).map((d) => d.damage)).toEqual([5000 * multiple])
      expect(brokenWhenDealt).toBe(true)
      expect(t.actions.at(-1)!.kind).toBe('trigger')
      expect(t.battle.enemies.isBroken(t.enemy)).toBe(true)
      t.enemyActs()
      t.turnStart(t.enemy, 2)
      expect(t.battle.enemies.isBroken(t.enemy)).toBe(false)
      expect(t.of('BREAK')).toHaveLength(before + 1)
    }
  })

  it('is used up: a later break without the Zone deals none', () => {
    const t = setup({ toughness: 30 })
    t.ult()
    t.act('a')
    t.turnStart(t.enemy)
    t.enemyActs()
    t.turnStart(t.enemy, 2)
    t.battle.timeline.modifiers.remove('rm', ZONE)
    expect(t.battle.enemies.reduceToughness(t.enemy, 30)).toBe(true)
    t.turnStart(t.enemy, 3)
    expect(t.of('BREAK').map((d) => d.damage)).toEqual([6000, 2500])
  })

  it('the enemy loses that turn and acts after 10% + 20% of her Break Effect of a gauge; no new Rebloom before it recovers', () => {
    for (const [be, delay] of [[1, 0.3], [1.8, 0.46]] as const) {
      const t = setup({ toughness: 30, be })
      const attacks: string[] = []
      t.battle.timeline.bus.on('enemyAttack', (e) => attacks.push(e.attack))
      t.ult()
      t.act('a')
      // The timeline has emptied the gauge by the time a turn starts, and refills it before the unit acts.
      t.battle.timeline.advance(t.enemy, 5)
      t.turnStart(t.enemy)
      t.battle.timeline.delay(t.enemy, 1)
      t.enemyActs()
      expect(attacks).toEqual([])
      expect(t.battle.timeline.av(t.enemy)).toBeCloseTo((delay * 10_000) / t.battle.timeline.spd(t.enemy), 9)
      t.act('a')
      expect(t.rm.quantities!.target_rebloom!()).toBe(false)
      t.turnStart(t.enemy, 2)
      t.enemyActs(2)
      expect(attacks).toHaveLength(1)
      t.act('a')
      expect(t.rm.quantities!.target_rebloom!()).toBe(true)
    }
  })

  it('needs the Zone at the time of the attack, but stays on the enemy after the Zone ends', () => {
    const without = setup({ toughness: 30 })
    without.act('a')
    without.turnStart(without.enemy)
    expect(without.of('BREAK').map((d) => d.damage)).toEqual([6000])

    const t = setup({ toughness: 60 })
    t.ult()
    t.act('a')
    t.battle.timeline.modifiers.remove('rm', ZONE)
    t.act('a')
    t.turnStart(t.enemy)
    expect(t.of('BREAK').map((d) => d.damage)).toEqual([6000, 2500])
  })

  it('an enemy that is not broken keeps it until a later recovery', () => {
    const t = setup({ toughness: 60 })
    t.ult()
    t.act('a')
    t.turnStart(t.enemy)
    expect(t.of('BREAK')).toEqual([])
    expect(t.rm.quantities!.target_rebloom!()).toBe(true)
    t.act('a')
    t.turnStart(t.enemy, 2)
    expect(t.of('BREAK').map((d) => d.damage)).toEqual([6000, 2500])
  })

  it('a frozen enemy keeps it until the turn it recovers', () => {
    const t = setup({ toughness: 30 })
    t.ult()
    t.act('a')
    t.battle.enemies.freeze(t.enemy)
    t.turnStart(t.enemy)
    expect(t.of('BREAK').map((d) => d.damage)).toEqual([6000])
    expect(t.rm.quantities!.target_rebloom!()).toBe(true)
  })

  it('a random hit leaves it there with the chance it landed', () => {
    const t = setup({ toughness: 100_000, enemyCount: 2 })
    t.ult()
    t.battle.performAction('a', 'x', 'basic', () => {
      t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'bounce', hits: 1, scaling: 1, hit: 0 }] })
    })
    for (const id of t.battle.enemies.ids) t.battle.enemies.reduceToughness(id, 100_000)
    t.turnStart(t.battle.enemies.ids[0]!)
    expect(t.of('BREAK').map((d) => d.damage)).toEqual([1250])
  })
})

describe('traces and eidolons', () => {
  it('B2: 5 energy at the start of her turns only', () => {
    const t = setup()
    t.turnStart('a')
    expect(t.energy()).toBe(0)
    t.turnStart('rm', 2)
    expect(t.energy()).toBe(5)
  })

  it('E2: ATK only against a broken enemy', () => {
    for (const [eidolon, on] of [[0, false], [2, true]] as const) {
      const t = setup({ eidolon, toughness: 30, enemyCount: 2 })
      expect(t.cond().e2AtkBoost).toBe(false)
      t.battle.enemies.reduceToughness(t.enemy, 30)
      expect(t.cond().e2AtkBoost).toBe(on)
      expect(t.own().e2AtkBoost).toBe(on)
      expect(t.cond('a', t.battle.enemies.ids.find((id) => id !== t.enemy)!).e2AtkBoost).toBe(false)
    }
  })

  it('E4: a break gives her Break Effect +100% for 3 turns (ends of her turns), before the Break DMG', () => {
    const t = setup({ eidolon: 4, toughness: 30, be: 0.8 })
    expect(t.own().e4BeBuff).toBe(false)
    t.act('a')
    expect(t.own().e4BeBuff).toBe(true)
    // The trace already reads the raised Break Effect: 180% gives the full 36%.
    t.skill()
    expect(t.cond().teamDmgBuff).toBeCloseTo(0.36)
    t.tick('rm', 1, 'turnStart')
    expect(t.mod(E4_MODIFIER)!.turnsLeft).toBe(3)
    for (const serial of [2, 3]) t.tick('rm', serial, 'turnEnd')
    expect(t.own().e4BeBuff).toBe(true)
    t.tick('rm', 4, 'turnEnd')
    expect(t.own().e4BeBuff).toBe(false)
  })

  it('Technique: the Skill at the start, without a Skill Point', () => {
    const t = setup()
    t.start(true)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.energy()).toBe(30)
    expect(t.cond().skillOvertoneBuff).toBe(true)
    const off = setup()
    off.start(false)
    expect(off.cond().skillOvertoneBuff).toBe(false)
  })
})

describe('knocked down', () => {
  it('everything of hers goes: Overtone, Zone, SPD, B1', () => {
    const t = setup()
    t.start()
    t.skill()
    t.ult()
    t.battle.party.takeDamage('rm', 1e12, t.enemy)
    expect(t.cond().skillOvertoneBuff).toBe(false)
    expect(t.cond().ultFieldActive).toBe(false)
    expect(t.cond().teamSpdBuff).toBe(false)
    expect(t.cond().teamBEBuff).toBe(false)
    expect(t.mod(SPD_BUFF, 'a')).toBeUndefined()
    expect(t.mod(OVERTONE)).toBeUndefined()
  })
})

describe('levels below maximum (K15a)', () => {
  it('level 1: the Basic ATK, the buffs and the multiples follow the level lines', () => {
    const table = loadLevelTable('1303', 0)!
    const levels = new LevelView(table, {
      abilities: { basic: 1, skill: 1, ult: 1, talent: 1 },
      majorTraces: [true, true, true],
      minorTraces: table.minor_traces.map(() => true),
      source: 'scenario',
      abilityVersion: 0,
    }, 0)
    const t = setup({ levels, toughness: 30 })
    t.start()
    t.skill()
    t.ult()
    // Level 1: Skill DMG 16% (32), RES PEN 15% (25), SPD 8% (10), Talent 60% (120), Rebloom 30% (50), Basic 50% (100).
    const injected = t.state().injectedBuffs
    expect(value(injected, 'DMG_PERCENT')).toBeCloseTo(-0.16)
    expect(value(injected, 'RES_PEN')).toBeCloseTo(-0.1)
    expect(value(injected, 'SPD_PERCENT')).toBeCloseTo(-0.02)
    expect(t.mod(SPD_BUFF, 'a')!.spdPct).toBeCloseTo(0.08)
    t.act('a')
    t.turnStart(t.enemy)
    expect(t.of('BREAK').map((d) => d.damage)).toEqual([3000, 1500])
    t.act('rm')
    expect(t.of('BASIC')[0]!.scaling).toBeCloseTo(0.5)
  })
})
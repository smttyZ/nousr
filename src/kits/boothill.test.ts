import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import type { TickPhase } from '../engine/modifiers'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Element } from '../scenario/types'
import { Boothill, boothillScalings, E2_BUFF, PHYSICAL_WEAKNESS, STANDOFF, toughnessCapFactor } from './boothill'
import type { Kit } from './kit'
import { isWeaknessImplant } from './weaknessImplants'

const generic = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const me = 'boothill'
const HIT = 1000
const BREAK_HIT = 5000

/** A teammate whose Basic ATK takes 30 toughness, weakness or not. */
const helper = (element: Element): Kit => ({
  characterId: 'helper',
  path: 'Harmony',
  element,
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: (target) =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', target: target ?? battle.primary, scaling: 1, hit: 0, toughness: 30, ignoresWeakness: true }] })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

interface Options {
  eidolon?: number
  enemyCount?: number
  toughness?: number
  weaknesses?: BattleSetup['weaknesses']
  techniques?: boolean
  speed?: number
  cycles?: number
  levels?: (l: MemberLevels) => void
  allyElement?: Element
}

function setup(o: Options = {}) {
  const eidolon = o.eidolon ?? 0
  const requests: DamageRequest[] = []
  let levels: LevelView | undefined
  if (o.levels) {
    const table = loadLevelTable('1315', 0)!
    const l = maxLevels(table, eidolon)
    o.levels(l)
    levels = new LevelView(table, l, eidolon)
  }
  const member = (key: string, kit: Kit, speed: number): MemberSetup => ({
    key,
    kit,
    eidolon: key === me ? eidolon : 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: speed },
    kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
    ...(key === me && levels && { levels }),
  })
  const battle = new Battle({
    members: [member(me, Boothill, o.speed ?? 100), member('ally', helper(o.allyElement ?? 'Ice'), 90)],
    policy: [
      { unit: me, use: 'skill', when: [] },
      { unit: me, use: 'basic', when: [] },
      { unit: 'ally', use: 'basic', when: [] },
    ],
    profile: { ...generic, toughness: o.toughness ?? 100_000 },
    enemyCount: o.enemyCount ?? 1,
    weaknesses: o.weaknesses ?? 'all',
    cycles: o.cycles ?? 2,
    start: { energy: 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel: {
      actionDamage: (request) => {
        requests.push(request)
        const hit = [{ damage: HIT, scaling: 1 }]
        return fakeResult({ BASIC: hit, ULT: hit, BREAK: [{ damage: BREAK_HIT }] }, { ...ZERO_STATS })
      },
    },
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: string[] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(`${a.actor}:${a.action}`))
  const instance = battle.member(me).instance
  const use = (name: 'basic' | 'skill' | 'ultimate', target?: string) => instance.actions[name]!.use(target)
  const can = (name: 'basic' | 'skill' | 'ultimate') => instance.actions[name]!.canUse()
  const q = (name: string) => instance.quantities![name]!()
  const start = () => instance.onBattleStart!({ techniques: o.techniques ?? false })
  const enemy = battle.primary
  const lastBy = (ability: string, from = 0) => dealt.slice(from).filter((d) => d.ability === ability)
  const sum = (ability: string, from = 0, on?: string) =>
    lastBy(ability, from).filter((d) => on === undefined || d.enemy === on).reduce((a, d) => a + d.damage, 0)
  const removed = (id = enemy) => battle.enemies.maxToughness(id) - battle.enemies.toughness(id)
  /** Wins the Standoff as a break would: the two events the battle emits. */
  const win = (id = enemy) => {
    battle.timeline.bus.emit('weaknessBroken', { enemy: id, attacker: 'ally', element: 'Ice', at: 0, cycle: 1 })
    battle.timeline.bus.emit('attackResolved', { attacker: 'ally', ability: 'BASIC', parts: [] })
  }
  /** Skill then an immediate win, `n` times: n Pocket Trickshots, the enemy left unbroken. */
  const stack = (n: number) => {
    for (let i = 0; i < n; i++) {
      battle.gainSkillPoints(1)
      use('skill')
      win()
    }
  }
  const tick = (unit: string, phase: TickPhase, serial: number) =>
    battle.timeline.modifiers.tick({ unit, serial, index: serial, at: 0, cycle: 1 }, phase)
  const attacker = (id = enemy) => instance.attackerState(id)
  const conditionals = (id = enemy) => attacker(id).characterConditionals!
  return { battle, instance, dealt, actions, requests, use, can, q, start, enemy, sum, lastBy, removed, win, stack, tick, attacker, conditionals }
}

describe('scalings and the toughness cap', () => {
  it('E0 is Lv6/10/10/10; E3 raises Ultimate and Basic ATK, E5 Skill and Talent', () => {
    const e0 = { basic: 1, enhanced: 2.2, ult: 4, delay: 0.4, vulnerability: 0.3, talent: [0.7, 1.2, 1.7] }
    expect(boothillScalings(2)).toEqual(e0)
    const e3 = { ...e0, basic: 1.1, enhanced: 2.42, ult: 4.32, delay: 0.42 }
    expect(boothillScalings(3)).toEqual(e3)
    expect(boothillScalings(5)).toEqual({ ...e3, vulnerability: 0.33, talent: [0.77, 1.32, 1.87] })
  })

  it('the Talent counts at most 480 toughness (16 x the Basic ATK\'s 30)', () => {
    expect(toughnessCapFactor(360)).toBe(1)
    expect(toughnessCapFactor(480)).toBe(1)
    // (0.5 + 4) / (0.5 + 8) for a 960 bar.
    expect(toughnessCapFactor(960)).toBeCloseTo(4.5 / 8.5, 12)
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic ATK: +1 SP, +20 energy, 100% (110%), 30 toughness', () => {
    for (const [eidolon, damage] of [[0, HIT], [3, 1.1 * HIT]] as const) {
      const t = setup({ eidolon })
      t.use('basic')
      expect(t.battle.skillPoints).toBe(4)
      expect(t.battle.party.get(me).energy).toBeCloseTo(20, 9)
      expect(t.sum('BASIC')).toBeCloseTo(damage, 9)
      expect(t.removed()).toBeCloseTo(30, 9)
    }
  })

  it('Skill: -1 SP and no energy of its own, then the Enhanced Basic ATK in the same turn (+30, no SP)', () => {
    const t = setup()
    t.use('skill')
    expect(t.actions).toEqual(['boothill:skill', 'boothill:enhanced_basic'])
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.party.get(me).energy).toBeCloseTo(30, 9)
    expect(t.sum('BASIC')).toBeCloseTo(2.2 * HIT, 9)
    expect(t.removed()).toBeCloseTo(60, 9)
    expect(t.q('standoff')).toBe(true)
  })

  it('no Skill during the Standoff, the Basic ATK only reaches its enemy, and the Skill refuses a second use', () => {
    const t = setup({ enemyCount: 3 })
    t.use('skill', 'enemy1')
    expect(t.can('skill')).toBe(false)
    expect(() => t.use('skill')).toThrow(/no Skill/)
    expect(() => t.use('basic', 'enemy2')).toThrow(/Standoff enemy/)
    const from = t.dealt.length
    t.use('basic')
    expect(t.lastBy('BASIC', from).map((d) => d.enemy)).toEqual(['enemy1'])
    expect(() => t.use('ultimate', 'ally')).toThrow()
  })

  it('needs a Skill Point', () => {
    const t = setup()
    t.battle.spendSkillPoints(3)
    expect(t.can('skill')).toBe(false)
  })

  it('a Skill repeated by another kit attacks once', () => {
    const t = setup()
    let repeated = false
    t.battle.timeline.bus.on('actionStarted', (a) => {
      if (a.action !== 'skill' || repeated) return
      repeated = true
      t.use('skill')
    })
    t.use('skill')
    expect(t.actions.filter((a) => a === 'boothill:enhanced_basic')).toHaveLength(1)
    expect(t.q('standoff')).toBe(true)
  })

  it('lasts for the Skill\'s turn and the next one: counted down at the start of his turns', () => {
    const t = setup({ cycles: 3 })
    t.battle.run()
    expect(t.actions.filter((a) => a.startsWith(me)).slice(0, 5)).toEqual([
      'boothill:skill', 'boothill:enhanced_basic', 'boothill:enhanced_basic', 'boothill:skill', 'boothill:enhanced_basic',
    ])
  })

  it('the enemy is Taunted onto him while it lasts', () => {
    const t = setup()
    const forced: (string | undefined)[] = []
    const real = t.battle.enemies.setForcedTarget.bind(t.battle.enemies)
    t.battle.enemies.setForcedTarget = (enemy, ally) => {
      forced.push(ally)
      real(enemy, ally)
    }
    t.use('skill')
    expect(forced).toEqual([me])
    expect(t.battle.timeline.modifiers.get(t.enemy, `${STANDOFF}:${me}`)?.debuff).toBe(true)
    t.win()
    expect(forced).toEqual([me, undefined])
    expect(t.battle.timeline.modifiers.has(t.enemy, `${STANDOFF}:${me}`)).toBe(false)
  })

  it('the +30% is Fribbels\' switch, on only against the Standoff enemy', () => {
    const t = setup({ enemyCount: 3 })
    expect(t.conditionals('enemy1').standoffActive).toBe(false)
    t.use('skill', 'enemy1')
    expect(t.conditionals('enemy1').standoffActive).toBe(true)
    expect(t.conditionals('enemy2').standoffActive).toBe(false)
  })

  it('keeps the Talent\'s and E6\'s Fribbels switches off', () => {
    const c = setup({ eidolon: 6 }).conditionals()
    expect(c.talentBreakDmgScaling).toBe(false)
    expect(c.e6AdditionalBreakDmg).toBe(false)
    expect(c.beToCritBoost).toBe(true)
  })

  it('ends without a stack when he is knocked down', () => {
    const t = setup()
    t.use('skill')
    t.battle.timeline.bus.emit('unitDowned', { unit: me, at: 0 })
    expect(t.q('standoff')).toBe(false)
    expect(t.q('pocket_trickshot')).toBe(0)
  })
})

describe('Pocket Trickshot', () => {
  it('a teammate breaking the Standoff enemy wins it: +1 stack, +10 energy, the Standoff ends', () => {
    const t = setup({ toughness: 90 })
    t.use('skill')
    expect(t.q('standoff')).toBe(true)
    const energy = t.battle.party.get(me).energy
    t.battle.member('ally').instance.actions.basic!.use()
    expect(t.q('pocket_trickshot')).toBe(1)
    expect(t.q('standoff')).toBe(false)
    expect(t.battle.party.get(me).energy - energy).toBeCloseTo(10, 9)
  })

  it('a break of another enemy wins nothing', () => {
    const t = setup({ enemyCount: 3 })
    t.use('skill', 'enemy1')
    t.win('enemy2')
    expect(t.q('pocket_trickshot')).toBe(0)
    expect(t.q('standoff')).toBe(true)
  })

  it('max 3, and Point Blank still pays at the cap; with B3 locked it pays nothing', () => {
    const t = setup()
    t.stack(3)
    expect(t.q('pocket_trickshot')).toBe(3)
    t.battle.party.setEnergy(me, 0)
    t.stack(1)
    expect(t.q('pocket_trickshot')).toBe(3)
    // Skill's Enhanced Basic ATK 30 + Point Blank 10.
    expect(t.battle.party.get(me).energy).toBeCloseTo(40, 9)

    const locked = setup({ levels: (l) => { l.majorTraces = [false, true, false] } })
    locked.use('skill')
    locked.win()
    expect(locked.battle.party.get(me).energy).toBeCloseTo(30, 9)
    expect(locked.conditionals().beToCritBoost).toBe(false)
  })

  it('each stack is +50% toughness of the 60, and is passed to Fribbels', () => {
    for (const [held, toughness] of [[0, 60], [1, 90], [2, 120], [3, 150]] as const) {
      const t = setup()
      t.stack(held)
      t.battle.gainSkillPoints(1)
      const before = t.removed()
      t.use('skill')
      expect(t.removed() - before).toBeCloseTo(toughness, 9)
      expect(t.conditionals().pocketTrickshotStacks).toBe(held)
    }
  })

  it('E1 starts with a stack, won without Point Blank', () => {
    const t = setup({ eidolon: 1 })
    t.start()
    expect(t.q('pocket_trickshot')).toBe(1)
    expect(t.battle.party.get(me).energy).toBe(0)
    expect(setup({ eidolon: 0 }).q('pocket_trickshot')).toBe(0)
  })

  it('E2: winning gives 1 SP and the Break Effect switch, once per turn', () => {
    const t = setup({ eidolon: 2 })
    expect(t.conditionals().e2BeBuff).toBe(false)
    t.use('skill')
    t.win()
    expect(t.battle.skillPoints).toBe(3)
    expect(t.conditionals().e2BeBuff).toBe(true)
    t.use('skill')
    t.win()
    expect(t.battle.skillPoints).toBe(2)
    t.battle.timeline.bus.emit('turnEnd', { unit: 'ally', serial: 5, index: 1, at: 0, cycle: 1 })
    t.use('skill')
    t.win()
    expect(t.battle.skillPoints).toBe(2)
  })

  it('E2\'s Break Effect lasts 2 of his turns, counted at their end', () => {
    const t = setup({ eidolon: 2 })
    t.use('skill')
    t.win()
    const id = `${E2_BUFF}:${me}`
    t.tick(me, 'turnStart', 10)
    t.tick(me, 'turnEnd', 10)
    t.tick(me, 'turnStart', 11)
    expect(t.battle.timeline.modifiers.has(me, id)).toBe(true)
    t.tick(me, 'turnEnd', 11)
    expect(t.battle.timeline.modifiers.has(me, id)).toBe(false)
  })

  it('E0 wins give no SP', () => {
    const t = setup()
    t.use('skill')
    t.win()
    expect(t.battle.skillPoints).toBe(2)
  })
})

describe('the Talent\'s Break DMG', () => {
  /** Holds `n` stacks, breaks the enemy quietly, then uses the Skill on it (which stays in the Standoff). */
  const broken = (n: number, o: Options = {}) => {
    const t = setup({ toughness: 480, ...o })
    t.stack(n)
    for (const id of t.battle.enemies.ids) t.battle.enemies.reduceToughness(id, 100_000)
    t.battle.gainSkillPoints(1)
    const from = t.dealt.length
    t.use('skill')
    return { t, from }
  }

  it('70 / 120 / 170% of his Break DMG by stacks, none without one, and the Standoff stays on a broken enemy', () => {
    for (const [n, multiple] of [[0, 0], [1, 0.7], [2, 1.2], [3, 1.7]] as const) {
      const { t, from } = broken(n)
      expect(t.sum('BREAK', from)).toBeCloseTo(multiple * BREAK_HIT, 6)
      expect(t.q('standoff')).toBe(true)
    }
  })

  it('77 / 132 / 187% at E5', () => {
    const { t, from } = broken(3, { eidolon: 5 })
    expect(t.sum('BREAK', from)).toBeCloseTo(1.87 * BREAK_HIT, 6)
  })

  it('counts at most 480 toughness', () => {
    const { t, from } = broken(1, { toughness: 960 })
    expect(t.sum('BREAK', from)).toBeCloseTo(0.7 * BREAK_HIT * (4.5 / 8.5), 6)
  })

  it('nothing against an enemy that stays unbroken', () => {
    const t = setup({ toughness: 480 })
    t.stack(3)
    t.battle.gainSkillPoints(1)
    const from = t.dealt.length
    t.use('skill')
    expect(t.sum('BREAK', from)).toBe(0)
  })

  it('the attack that breaks the enemy deals it with the stacks held before, and only then is the stack won', () => {
    const t = setup({ toughness: 200 })
    t.stack(1)
    t.battle.gainSkillPoints(1)
    const from = t.dealt.length
    // 60 (stacking) then 90 from 200 does not break; the second Enhanced Basic ATK does.
    t.use('skill')
    expect(t.q('pocket_trickshot')).toBe(1)
    const inStandoff: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => inStandoff.push(t.conditionals().standoffActive))
    t.use('basic')
    // The Standoff (and its Vulnerability) is still on when the Talent is priced: it is settled after the whole attack.
    expect(inStandoff).toEqual([true, true, true])
    // The Weakness Break's own Break DMG, then the Talent's 70% (1 stack, not 2).
    expect(t.lastBy('BREAK', from).map((d) => d.damage)).toEqual([BREAK_HIT, 0.7 * BREAK_HIT])
    expect(t.q('pocket_trickshot')).toBe(2)
    expect(t.q('standoff')).toBe(false)
  })

  it('E6: 40% of the multiple again on the target and 70% of it on each neighbour', () => {
    const { t, from } = broken(3, { eidolon: 6, enemyCount: 3 })
    const primary = t.battle.primary
    expect(t.sum('BREAK', from, primary)).toBeCloseTo(1.87 * 1.4 * BREAK_HIT, 6)
    for (const neighbour of t.battle.adjacentEnemies(primary)) expect(t.sum('BREAK', from, neighbour)).toBeCloseTo(1.87 * 0.7 * BREAK_HIT, 6)
    expect(t.battle.adjacentEnemies(primary)).toHaveLength(2)
  })

  it('E4 and below: only the target', () => {
    const { t, from } = broken(1, { eidolon: 4, enemyCount: 3 })
    expect(t.lastBy('BREAK', from).map((d) => d.enemy)).toEqual([t.battle.primary])
  })
})

describe('Ultimate, Technique and the Physical Weakness', () => {
  const ult = (t: ReturnType<typeof setup>, target?: string) => {
    t.battle.party.setEnergy(me, 115)
    t.use('ultimate', target)
  }

  it('400% (432%), 90 toughness, then a 40% (42%) delay; 5 energy', () => {
    for (const [eidolon, damage, delay] of [[0, 4 * HIT, 0.4], [3, 4.32 * HIT, 0.42]] as const) {
      const t = setup({ eidolon })
      const av = () => t.battle.timeline.order().find((u) => u.unit === t.enemy)!.av
      const before = av()
      ult(t)
      expect(t.sum('ULT')).toBeCloseTo(damage, 9)
      expect(t.removed()).toBeCloseTo(90, 9)
      expect(av() - before).toBeCloseTo((delay * 10_000) / generic.spd, 6)
      expect(t.battle.party.get(me).energy).toBeCloseTo(5, 9)
    }
  })

  it('needs 115 energy', () => {
    const t = setup()
    t.battle.party.setEnergy(me, 114)
    expect(t.can('ultimate')).toBe(false)
    expect(() => t.use('ultimate')).toThrow()
  })

  it('the implant lets all his attacks take toughness from that enemy, and only that one', () => {
    const t = setup({ weaknesses: ['Ice'], enemyCount: 3 })
    ult(t, 'enemy1')
    expect(t.removed('enemy1')).toBeCloseTo(90, 9)
    t.use('basic', 'enemy1')
    expect(t.removed('enemy1')).toBeCloseTo(120, 9)
    t.use('basic', 'enemy2')
    expect(t.removed('enemy2')).toBe(0)
    t.use('skill', 'enemy1')
    expect(t.removed('enemy1')).toBeCloseTo(180, 9)
  })

  it('lasts 2 of the enemy\'s turns and counts as a Weakness implant', () => {
    const t = setup()
    ult(t)
    const id = `${PHYSICAL_WEAKNESS}:${me}`
    expect(isWeaknessImplant(id)).toBe(true)
    t.tick(t.enemy, 'turnStart', 20)
    t.tick(t.enemy, 'turnEnd', 20)
    t.tick(t.enemy, 'turnStart', 21)
    expect(t.battle.timeline.modifiers.has(t.enemy, id)).toBe(true)
    t.tick(t.enemy, 'turnEnd', 21)
    expect(t.battle.timeline.modifiers.has(t.enemy, id)).toBe(false)
  })

  it('refuses with another Physical character when Physical is not a listed Weakness', () => {
    const t = setup({ weaknesses: ['Ice'], allyElement: 'Physical' })
    expect(() => ult(t)).toThrow(/NOT MODELLED/)
    ult(setup({ weaknesses: ['Physical'], allyElement: 'Physical' }))
  })

  it('Technique: only the first Skill implants it', () => {
    const t = setup({ techniques: true })
    t.start()
    const id = `${PHYSICAL_WEAKNESS}:${me}`
    t.use('skill')
    expect(t.battle.timeline.modifiers.has(t.enemy, id)).toBe(true)
    t.battle.timeline.modifiers.remove(t.enemy, id)
    t.win()
    t.use('skill')
    expect(t.battle.timeline.modifiers.has(t.enemy, id)).toBe(false)

    const off = setup()
    off.start()
    off.use('skill')
    expect(off.battle.timeline.modifiers.has(off.enemy, id)).toBe(false)
  })
})

describe('ability levels', () => {
  it('lower Basic, Enhanced, Ultimate, delay, vulnerability and Talent levels are followed', () => {
    const t = setup({ toughness: 480, levels: (l) => Object.assign(l.abilities, { basic: 1, skill: 1, ult: 1, talent: 1 }) })
    t.use('basic')
    expect(t.sum('BASIC')).toBeCloseTo(0.5 * HIT, 9)
    t.battle.party.setEnergy(me, 115)
    const av = () => t.battle.timeline.order().find((u) => u.unit === t.enemy)!.av
    const before = av()
    t.use('ultimate')
    expect(t.sum('ULT')).toBeCloseTo(2.4 * HIT, 9)
    expect(av() - before).toBeCloseTo((0.3 * 10_000) / generic.spd, 6)
    t.battle.gainSkillPoints(1)
    let from = t.dealt.length
    t.use('skill')
    expect(t.sum('BASIC', from)).toBeCloseTo(1.1 * HIT, 9)
    expect(t.attacker().injectedBuffs).toEqual([expect.objectContaining({ stat: 'VULNERABILITY', value: expect.closeTo(-0.15, 9) })])
    t.win()
    t.battle.enemies.reduceToughness(t.enemy, 100_000)
    t.battle.gainSkillPoints(1)
    from = t.dealt.length
    t.use('skill')
    expect(t.sum('BREAK', from)).toBeCloseTo(0.35 * BREAK_HIT, 6)
  })

  it('at maximum levels nothing is injected', () => {
    const t = setup()
    t.use('skill')
    expect(t.attacker().injectedBuffs).toBeUndefined()
  })
})

import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { EX_DMG, ImbibitorLunae, imbibitorLunaeScalings, OUTROAR, RIGHTEOUS } from './imbibitorLunae'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(): DamageKernel {
  return {
    actionDamage() {
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 0 }] })
    },
  }
}

/** A teammate that can spend Skill Points and use an Ultimate. */
const ally: Kit = {
  characterId: '1308',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      spend: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'spend', 'skill', () => battle.spendSkillPoints(1)) },
      spend5: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'spend5', 'skill', () => battle.spendSkillPoints(5)) },
      ult: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(self.key, 'ult', 'ultimate', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options {
  eidolon?: number
  ex?: boolean
  levels?: LevelView
  skillPoints?: number
  enemies?: number
  techniques?: boolean
  overrides?: Partial<BattleSetup>
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const dh: MemberSetup = {
    key: 'dh',
    kit: ImbibitorLunae,
    eidolon,
    affinitiveEidolon: options.ex ?? false,
    ...(options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 102 },
    kernel: { unit: { characterId: '1213', lightConeId: '23015', eidolon, superimposition: 1 }, build: noBuild },
  }
  const other: MemberSetup = {
    key: 'ally',
    kit: ally,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [dh, other],
    policy: [{ unit: 'dh', use: 'basic', when: [] }, { unit: 'ally', use: 'ult', when: [] }],
    profile,
    enemyCount: options.enemies ?? 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel: makeKernel(),
    ...options.overrides,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: options.techniques ?? false })

  const me = battle.member('dh').instance
  const actions: EngineEvents['actionUsed'][] = []
  const attacks: { ability: string, parts: readonly HitPart[], state: Record<string, unknown>, injected: { stat: string, value: number }[] }[] = []
  const sp: number[] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  battle.timeline.bus.on('skillPointsChanged', (c) => sp.push(c.amount))
  battle.timeline.bus.on('attackResolved', (a) => {
    const state = me.attackerState(battle.primary)
    attacks.push({ ability: a.ability, parts: a.parts, state: { ...state.characterConditionals }, injected: [...(state.injectedBuffs ?? [])] })
  })

  const read = (name: string) => me.quantities![name]!() as number
  const use = (name: string, target?: string) => me.actions[name]!.use(target)
  const can = (name: string) => me.actions[name]!.canUse()
  const friend = (name: string) => battle.member('ally').instance.actions[name]!.use()
  const ult = () => {
    battle.party.setEnergy('dh', 140)
    use('ultimate')
  }
  const energy = () => battle.party.get('dh').energy
  const stacks = () => attacks.map((a) => a.state.talentRighteousHeartStacks)
  const outroar = () => attacks.map((a) => a.state.skillOutroarStacks)
  /** Total multiple on the primary and on each neighbour. */
  const totals = () => {
    let main = 0
    let adjacent = 0
    let toughness = 0
    let adjacentToughness = 0
    for (const { parts } of attacks) {
      for (const p of parts) {
        main += p.shape === 'bounce' ? 0 : p.scaling
        toughness += p.toughness ?? 0
        if (p.shape === 'blast') {
          adjacent += p.adjacent
          adjacentToughness += p.adjacentToughness ?? 0
        }
      }
    }
    return { main, adjacent, toughness, adjacentToughness }
  }
  return { battle, actions, attacks, sp, me, read, use, can, friend, ult, energy, stacks, outroar, totals }
}

describe('the four Basic ATKs', () => {
  const cases = [
    { name: 'basic', hits: 2, main: 1, adj: 0, t: 30, at: 0, energy: 20 },
    { name: 'transcendence', hits: 3, main: 2.6, adj: 0, t: 60, at: 0, energy: 30 },
    { name: 'divine_spear', hits: 5, main: 3.8, adj: 0.6, t: 90, at: 30, energy: 35 },
    { name: 'fulgurant_leap', hits: 7, main: 5, adj: 1.8, t: 120, at: 60, energy: 40 },
  ]
  it.each(cases)('$name: hits, multiples, toughness, energy and log', ({ name, hits, main, adj, t, at, energy: gained }) => {
    const b = setup()
    b.use(name)
    expect(b.attacks).toHaveLength(hits)
    const total = b.totals()
    expect(total.main).toBeCloseTo(main, 10)
    expect(total.adjacent).toBeCloseTo(adj, 10)
    expect(total.toughness).toBeCloseTo(t, 10)
    expect(total.adjacentToughness).toBeCloseTo(at, 10)
    // 15 at the start of battle (trace).
    expect(b.energy()).toBeCloseTo(15 + gained, 10)
    expect(b.actions.at(-1)).toMatchObject({ action: name, kind: 'basic' })
  })

  it('E3: 110 / 286 / 418+66 / 550+198', () => {
    for (const [name, main, adj] of [['basic', 1.1, 0], ['transcendence', 2.86, 0], ['divine_spear', 4.18, 0.66], ['fulgurant_leap', 5.5, 1.98]] as const) {
      const b = setup({ eidolon: 3 })
      b.use(name)
      expect(b.totals().main).toBeCloseTo(main, 10)
      expect(b.totals().adjacent).toBeCloseTo(adj, 10)
    }
  })

  it('the hit splits are the script\'s, and the adjacent part is from the 4th hit', () => {
    const b = setup()
    b.use('fulgurant_leap')
    expect(b.attacks.map((a) => a.parts[0]!.shape)).toEqual(['single', 'single', 'single', 'blast', 'blast', 'blast', 'blast'])
    expect(b.attacks.map((a) => (a.parts[0] as { scaling: number }).scaling)).toEqual([0.71, 0.71, 0.71, 0.71, 0.71, 0.71, 0.74].map((v) => expect.closeTo(v, 10)))
    const c = setup()
    c.use('basic')
    expect(c.attacks.map((a) => (a.parts[0] as { scaling: number }).scaling)).toEqual([0.3, 0.7])
  })

  it('a target can be named; an ally cannot', () => {
    const b = setup()
    b.use('transcendence', 'enemy1')
    expect(b.attacks[0]!.parts[0]).toMatchObject({ target: 'enemy1' })
    expect(() => b.use('basic', 'ally')).toThrow(/not an enemy/)
  })

  it('basicEnhanced follows the action and is back to 0 after it', () => {
    const b = setup()
    b.use('divine_spear')
    expect(new Set(b.attacks.map((a) => a.state.basicEnhanced))).toEqual(new Set([2]))
    expect(b.me.attackerState(b.battle.primary).characterConditionals!.basicEnhanced).toBe(0)
  })
})

describe('Skill Points and Squama', () => {
  it('the Basic gains 1; the enhanced ones cost 1, 2, 3', () => {
    for (const [name, after] of [['basic', 4], ['transcendence', 2], ['divine_spear', 1], ['fulgurant_leap', 0]] as const) {
      const b = setup({ skillPoints: 3 })
      b.use(name)
      expect(b.battle.skillPoints).toBe(after)
    }
  })

  it('Squama pays first, and is announced as consumption', () => {
    const b = setup({ skillPoints: 3 })
    b.ult()
    expect(b.read('squama')).toBe(2)
    b.use('fulgurant_leap')
    expect(b.read('squama')).toBe(0)
    expect(b.battle.skillPoints).toBe(2)
    expect(b.sp).toEqual([-2, -1])
  })

  it('Squama alone pays with no Skill Points, and caps at 3 (Affinitive: 4)', () => {
    const b = setup({ skillPoints: 0 })
    b.ult()
    b.ult()
    expect(b.read('squama')).toBe(3)
    expect(b.can('fulgurant_leap')).toBe(true)
    b.use('fulgurant_leap')
    expect(b.sp).toEqual([-3])
    const x = setup({ skillPoints: 0, ex: true })
    x.ult()
    x.ult()
    x.ult()
    expect(x.read('squama')).toBe(4)
  })

  it('cannot use what cannot be paid', () => {
    const b = setup({ skillPoints: 1 })
    expect([b.can('basic'), b.can('transcendence'), b.can('divine_spear'), b.can('fulgurant_leap'), b.can('skill')]).toEqual([true, true, false, false, true])
    const empty = setup({ skillPoints: 0 })
    expect([empty.can('transcendence'), empty.can('skill'), empty.can('basic')]).toEqual([false, false, true])
  })

  it('skill: the deepest enhancement that can be paid, never past 3', () => {
    for (const [points, name] of [[1, 'transcendence'], [2, 'divine_spear'], [3, 'fulgurant_leap'], [5, 'fulgurant_leap']] as const) {
      const b = setup({ skillPoints: points })
      b.use('skill')
      expect(b.actions.at(-1)!.action).toBe(name)
    }
  })

  it('technique gives 1 Squama, trace 1 gives 15 energy', () => {
    const b = setup({ techniques: true })
    expect(b.read('squama')).toBe(1)
    expect(b.energy()).toBe(15)
    expect(setup().read('squama')).toBe(0)
  })
})

describe('Righteous Heart and Outroar', () => {
  it('one stack after each hit, at most 6', () => {
    const b = setup()
    b.use('fulgurant_leap')
    // Read after each attack call, before the stack of that hit is added.
    expect(b.stacks()).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(b.read('righteous_heart')).toBe(6)
  })

  it('E1: two per hit, at most 10', () => {
    const b = setup({ eidolon: 1 })
    b.use('fulgurant_leap')
    expect(b.stacks()).toEqual([0, 2, 4, 6, 8, 10, 10])
  })

  it('Outroar comes before each hit from the 4th, at most 4', () => {
    const b = setup()
    b.use('fulgurant_leap')
    expect(b.outroar()).toEqual([0, 0, 0, 1, 2, 3, 4])
    const c = setup()
    c.use('divine_spear')
    expect(c.outroar()).toEqual([0, 0, 0, 1, 2])
    c.use('divine_spear')
    expect(c.outroar().slice(5)).toEqual([2, 2, 2, 3, 4])
    const d = setup()
    d.use('transcendence')
    expect(d.outroar()).toEqual([0, 0, 0])
  })

  /** Runs a battle in which `script` takes the place of his first turn, and reads the two stack counts at the start of each turn. */
  const turns = (eidolon: number, script: (b: ReturnType<typeof setup>) => void) => {
    const seen: [number, number][] = []
    const b = setup({ eidolon, overrides: { cycles: 3 } })
    const basic = b.me.actions.basic!
    const original = basic.use.bind(basic)
    basic.use = (target) => {
      seen.push([b.read('righteous_heart'), b.read('outroar')])
      if (seen.length === 1) script(b)
      else original(target)
    }
    b.battle.run()
    return seen
  }

  it('gained on his turn: gone at its end; E4 keeps Outroar to the end of the next turn', () => {
    const plain = turns(0, (b) => b.use('fulgurant_leap'))
    expect(plain[1]).toEqual([0, 0])
    const e4 = turns(4, (b) => b.use('fulgurant_leap'))
    expect(e4[1]).toEqual([0, 4])
    expect(e4[2]).toEqual([0, 0])
  })

  it('Righteous Heart from an Ultimate before his turn is still there in it', () => {
    const b = setup({ overrides: { cycles: 3 } })
    b.ult()
    const seen: number[] = []
    const basic = b.me.actions.basic!
    const original = basic.use.bind(basic)
    basic.use = (target) => {
      seen.push(b.read('righteous_heart'))
      original(target)
    }
    b.battle.run()
    expect(seen.slice(0, 2)).toEqual([3, 0])
  })

  it('gained outside his turn (Ultimate): kept to the end of his next turn', () => {
    const b = setup()
    b.ult()
    expect(b.read('righteous_heart')).toBe(3)
    const { modifiers } = b.battle.timeline
    expect(modifiers.get('dh', `${RIGHTEOUS}:dh`)!.duration).toMatchObject({ turns: 1, tick: 'turnEnd', countApplicationTurn: true })
    b.use('fulgurant_leap')
    expect(modifiers.get('dh', `${OUTROAR}:dh`)!.duration).toMatchObject({ turns: 1, tick: 'turnEnd', countApplicationTurn: true })
    const e4 = setup({ eidolon: 4 })
    e4.use('divine_spear')
    expect(e4.battle.timeline.modifiers.get('dh', `${OUTROAR}:dh`)!.duration!.turns).toBe(2)
  })
})

describe('Ultimate', () => {
  it('3 hits of 30 / 30 / 40%, 300% and 140% adjacent, toughness 60 each, 2 Squama, +5 energy', () => {
    const b = setup()
    b.ult()
    expect(b.attacks.map((a) => (a.parts[0] as { scaling: number }).scaling)).toEqual([0.9, 0.9, 1.2].map((v) => expect.closeTo(v, 10)))
    expect(b.totals()).toEqual({ main: expect.closeTo(3, 10), adjacent: expect.closeTo(1.4, 10), toughness: expect.closeTo(60, 10), adjacentToughness: expect.closeTo(60, 10) })
    expect(b.stacks()).toEqual([0, 1, 2])
    expect(b.energy()).toBe(5)
    expect(b.read('squama')).toBe(2)
  })

  it('E5: 324% and 151.2%; E2: 3 Squama', () => {
    const b = setup({ eidolon: 5 })
    b.ult()
    expect(b.totals().main).toBeCloseTo(3.24, 10)
    expect(b.totals().adjacent).toBeCloseTo(1.512, 10)
    expect(b.read('squama')).toBe(3)
  })

  it('needs 140 energy', () => {
    const b = setup()
    b.battle.party.setEnergy('dh', 139)
    expect(b.can('ultimate')).toBe(false)
    b.battle.party.setEnergy('dh', 140)
    expect(b.can('ultimate')).toBe(true)
  })

  it('E2 advances him outside his turn, not before he has acted in it', () => {
    const advances = (eidolon: number, when: 'outside' | 'before' | 'after') => {
      const b = setup({ eidolon })
      const moved: string[] = []
      b.battle.timeline.bus.on('gaugeChanged', (g) => moved.push(g.unit))
      if (when === 'outside') b.ult()
      else {
        const basic = b.battle.member('dh').instance.actions.basic!
        const original = basic.use.bind(basic)
        let done = false
        basic.use = () => {
          if (!done && when === 'before') b.ult()
          original()
          if (!done && when === 'after') b.ult()
          done = true
        }
        b.battle.run()
      }
      return moved.filter((u) => u === 'dh').length
    }
    expect(advances(2, 'outside')).toBe(1)
    expect(advances(1, 'outside')).toBe(0)
    expect(advances(2, 'before')).toBe(0)
    expect(advances(2, 'after')).toBe(1)
  })
})

describe('E6', () => {
  it('a stack per other ally Ultimate (3), for the next Fulgurant Leap only', () => {
    const b = setup({ eidolon: 6, skillPoints: 5 })
    for (let i = 0; i < 4; i++) b.friend('ult')
    expect(b.read('e6_stacks')).toBe(3)
    b.ult()
    expect(b.read('e6_stacks')).toBe(3)
    b.use('divine_spear')
    expect(b.read('e6_stacks')).toBe(3)
    b.attacks.length = 0
    b.use('fulgurant_leap')
    expect(b.attacks.map((a) => a.state.e6ResPenStacks)).toEqual(Array(7).fill(3))
    expect(b.read('e6_stacks')).toBe(0)
    const own = setup({ eidolon: 6 })
    own.ult()
    expect(own.read('e6_stacks')).toBe(0)
    const e5 = setup({ eidolon: 5 })
    e5.friend('ult')
    expect(e5.read('e6_stacks')).toBe(0)
  })
})

describe('the Affinitive Eidolon', () => {
  it('after 5 consumed by allies: 6 hits of 500% on all, +240% for 3 turns first, 1 Squama and 5 energy', () => {
    const b = setup({ ex: true, skillPoints: 5 })
    b.friend('spend5')
    expect(b.actions.map((a) => a.action)).toEqual(['spend5', 'affinitive_follow_up'])
    expect(b.actions[1]).toMatchObject({ kind: 'followUp', followUp: true })
    expect(b.attacks.map((a) => a.ability)).toEqual(Array(6).fill('FUA'))
    expect(b.attacks.map((a) => a.parts[0]!.shape)).toEqual(Array(6).fill('aoe'))
    expect(b.totals().main).toBeCloseTo(5, 10)
    expect(b.totals().toughness).toBeCloseTo(30, 10)
    expect(b.attacks.map((a) => a.state.ex1DmgBuff)).toEqual(Array(6).fill(true))
    expect(b.stacks()).toEqual([0, 1, 2, 3, 4, 5])
    expect(b.read('squama')).toBe(1)
    expect(b.energy()).toBe(20)
    expect(b.battle.timeline.modifiers.get('dh', `${EX_DMG}:dh`)!.duration).toMatchObject({ turns: 3, tick: 'turnEnd', countApplicationTurn: false })
    expect(b.read('skill_points_counted')).toBe(0)
  })

  it('allies and his own cost count together, and reaching 5 sets it off', () => {
    const b = setup({ ex: true, skillPoints: 5 })
    for (let i = 0; i < 3; i++) b.friend('spend')
    expect(b.actions.filter((a) => a.followUp)).toHaveLength(0)
    expect(b.read('skill_points_counted')).toBe(3)
    b.use('divine_spear')
    expect(b.actions.filter((a) => a.followUp)).toHaveLength(1)
    expect(b.read('skill_points_counted')).toBe(0)
  })

  it('Squama counts as consumed, and what is over 5 stays counted', () => {
    const b = setup({ ex: true, skillPoints: 5 })
    b.friend('spend')
    b.ult()
    b.use('fulgurant_leap') // 2 Squama and 1 Skill Point
    expect(b.read('skill_points_counted')).toBe(4)
    expect(b.actions.filter((a) => a.followUp)).toHaveLength(0)
    const over = setup({ ex: true, skillPoints: 5 })
    for (let i = 0; i < 4; i++) over.friend('spend')
    over.ult()
    over.use('fulgurant_leap')
    // 4 by the ally + 3 by him: one Follow-Up, 2 over.
    expect(over.actions.filter((a) => a.followUp)).toHaveLength(1)
    expect(over.read('skill_points_counted')).toBe(2)
  })

  it('10 consumed by the end of one action gives two', () => {
    const b = setup({ ex: true, skillPoints: 5 })
    b.battle.spendSkillPoints(5)
    b.battle.gainSkillPoints(5)
    b.friend('spend5')
    expect(b.actions.filter((a) => a.followUp)).toHaveLength(2)
    expect(b.read('skill_points_counted')).toBe(0)
    // The second one's own Squama makes two, one from each.
    expect(b.read('squama')).toBe(2)
  })

  it('the +240% is there for 3 of his turns after one launched outside them', () => {
    const b = setup({ ex: true, skillPoints: 5, overrides: { cycles: 5 } })
    b.friend('spend5')
    const seen: boolean[] = []
    const basic = b.me.actions.basic!
    const original = basic.use.bind(basic)
    basic.use = (target) => {
      seen.push(b.me.quantities!.affinitive_dmg!() as boolean)
      original(target)
    }
    b.battle.run()
    expect(seen.slice(0, 4)).toEqual([true, true, true, false])
  })

  it('the Follow-Up comes after the action that consumed, not inside it', () => {
    const b = setup({ ex: true, skillPoints: 5 })
    b.friend('spend')
    b.friend('spend')
    b.use('fulgurant_leap')
    expect(b.actions.map((a) => a.action)).toEqual(['spend', 'spend', 'fulgurant_leap', 'affinitive_follow_up'])
    expect(b.attacks.slice(0, 7).map((a) => a.state.ex1DmgBuff)).toEqual(Array(7).fill(false))
  })

  it('an action inside the consuming one ending does not set it off early', () => {
    const b = setup({ ex: true, skillPoints: 5 })
    b.battle.performAction('ally', 'outer', 'skill', () => {
      b.battle.spendSkillPoints(5)
      b.battle.performAction('ally', 'inner', 'trigger', () => {})
    })
    expect(b.actions.map((a) => a.action)).toEqual(['inner', 'outer', 'affinitive_follow_up'])
  })

  it('without it, no Follow-Up and no buff', () => {
    const b = setup()
    b.friend('spend5')
    expect(b.actions).toHaveLength(1)
    expect(b.me.attackerState(b.battle.primary).characterConditionals!.ex1DmgBuff).toBe(false)
  })
})

describe('levels below the maximum', () => {
  const view = (change: (l: MemberLevels) => void) => {
    const table = loadLevelTable('1213', 0)!
    const levels = maxLevels(table, 0)
    change(levels)
    return new LevelView(table, levels, 0)
  }

  it('multiples scale by the level table and the stack values are corrected', () => {
    const b = setup({ levels: view((l) => Object.assign(l.abilities, { basic: 5, skill: 9, ult: 9, talent: 9 })) })
    b.use('fulgurant_leap')
    expect(b.totals().main).toBeCloseTo(4.5, 10)
    expect(b.totals().adjacent).toBeCloseTo(1.62, 10)
    const injected = b.me.attackerState(b.battle.primary).injectedBuffs!
    // Talent 9: 9.375% a stack against 10% (6 stacks); skill 9: 11.25% against 12% (4).
    expect(injected.map((i) => [i.stat, i.value])).toEqual([['DMG_PERCENT', expect.closeTo(-0.0375, 10)], ['CRIT_DMG', expect.closeTo(-0.03, 10)]])
    b.attacks.length = 0
    b.ult()
    expect(b.totals().main).toBeCloseTo(2.85, 10)
    expect(b.totals().adjacent).toBeCloseTo(1.33, 10)
  })

  it('a locked trace 1 gives no start energy', () => {
    expect(setup({ levels: view((l) => { l.majorTraces[0] = false }) }).energy()).toBe(0)
  })

  it('max levels inject nothing', () => {
    const b = setup()
    b.use('fulgurant_leap')
    expect(b.me.attackerState(b.battle.primary).injectedBuffs).toEqual([])
  })
})

describe('scalings', () => {
  it('by eidolon', () => {
    expect(imbibitorLunaeScalings(0)).toMatchObject({ righteous: 0.1, outroar: 0.12 })
    expect(imbibitorLunaeScalings(5)).toMatchObject({ righteous: 0.11, outroar: 0.132 })
  })
})

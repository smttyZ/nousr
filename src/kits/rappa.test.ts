import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageRequest } from '../kernel/types'
import type { Kit } from './kit'
import { BREAK_VULNERABILITY, E4_MODIFIER, Rappa, rappaScalings, witheredLeafValue } from './rappa'

const generic = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** The fake kernel's Super Break price of 30 toughness, against a broken enemy. */
const SUPER_UNIT = 3000
const BREAK_HIT = 5000

/** A made-up teammate with nothing but a Basic ATK that can take toughness. */
const helper: Kit = {
  characterId: 'helper',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30, ignoresWeakness: true }] })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function levelView(eidolon: number, majorTraces: boolean[]): LevelView {
  const table = loadLevelTable('1317', 0)!
  return new LevelView(table, { ...maxLevels(table, eidolon), majorTraces }, eidolon)
}

interface Options {
  eidolon?: number
  enemyCount?: number
  toughness?: number
  weaknesses?: BattleSetup['weaknesses']
  techniques?: boolean
  wbe?: number
  atk?: number
  majors?: boolean[]
  speed?: number
  allySpeed?: number
  hook?: boolean
  cycles?: number
}

function setup(o: Options = {}) {
  const eidolon = o.eidolon ?? 0
  const requests: DamageRequest[] = []
  const s = rappaScalings(eidolon)
  const stats = { atk: o.atk ?? 0 }
  const rappa: MemberSetup = {
    key: 'rappa',
    kit: Rappa,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: o.speed ?? 200 },
    kernel: { unit: { characterId: '1317', lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
    ...(o.majors && { levels: levelView(eidolon, o.majors) }),
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: helper,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd: o.allySpeed ?? 100 },
    kernel: { unit: { characterId: 'helper', lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [rappa, ally],
    policy: [{ unit: 'rappa', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile: { ...generic, toughness: o.toughness ?? 100_000 },
    enemyCount: o.enemyCount ?? 1,
    weaknesses: o.weaknesses ?? 'all',
    cycles: o.cycles ?? 2,
    start: { energy: 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel: {
      actionDamage: (request) => {
        requests.push(request)
        const broken = request.enemy?.weaknessBroken === true
        return fakeResult(
          {
            BASIC: [{ damage: 1000 * s.basic, scaling: s.basic }],
            SKILL: [{ damage: 1000 * s.skill, scaling: s.skill }],
            BREAK: [{ damage: BREAK_HIT }],
            ...(request.superBreak && { SUPER_BREAK: [{ damage: broken ? SUPER_UNIT : SUPER_UNIT * 0.9 }] }),
          },
          { ...ZERO_STATS, ATK: stats.atk, breakEfficiency: o.wbe ?? 0 },
        )
      },
    },
  })
  /** Every Break DMG the kit asked the (not yet existing) engine hook for. */
  const asked: { enemy: string, multiple: number, broken: boolean }[] = []
  if (o.hook !== false) {
    Object.assign(battle, {
      dealBreakDamage: (attacker: string, enemy: string, multiple: number) => {
        expect(attacker).toBe('rappa')
        asked.push({ enemy, multiple, broken: battle.enemies.isBroken(enemy) })
        return 0
      },
    })
  }
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))
  const me = battle.member('rappa').instance
  const use = (name: 'basic' | 'skill' | 'ultimate', target?: string) => me.actions[name]!.use(target)
  const read = (name: string) => me.quantities![name]!() as number
  const energy = () => battle.party.get('rappa').energy
  const ult = () => {
    battle.party.setEnergy('rappa', 140)
    use('ultimate')
  }
  const of = (ability: string) => dealt.filter((d) => d.ability === ability)
  const damage = (ability: string) => of(ability).map((d) => d.damage)
  const left = (enemy = 'enemy1') => battle.enemies.toughness(enemy)
  /** Breaks an enemy with the helper's 30 toughness hit (give the profile a multiple of 30). */
  const allyHit = () => battle.member('ally').instance.actions.basic!.use()
  return { battle, requests, asked, dealt, actions, me, use, read, energy, ult, of, damage, left, allyHit, stats }
}

describe('Rappa: Basic ATK and Skill', () => {
  it('Basic ATK: 100% (E5 110%) on one enemy, 30 toughness in two hits, 20 energy, 1 Skill Point', () => {
    for (const [eidolon, multiple] of [[0, 1], [5, 1.1]] as const) {
      const t = setup({ eidolon, toughness: 300 })
      t.use('basic')
      expect(t.damage('BASIC')).toEqual([expect.closeTo(1000 * multiple, 9)])
      expect(t.left()).toBeCloseTo(270, 9)
      expect(t.battle.skillPoints).toBe(4)
    }
    const t = setup({ eidolon: 0 })
    t.use('basic')
    expect(t.energy()).toBeCloseTo(20, 9)
  })

  it('Skill: 120% (E3 132%) on every enemy, 30 toughness each, 30 energy, costs a Skill Point', () => {
    for (const [eidolon, multiple] of [[0, 1.2], [3, 1.32]] as const) {
      const t = setup({ eidolon, enemyCount: 3, toughness: 300 })
      t.use('skill')
      expect(t.damage('SKILL')).toEqual([1, 2, 3].map(() => expect.closeTo(1000 * multiple, 9)))
      expect(t.left('enemy3')).toBeCloseTo(270, 9)
      expect(t.energy()).toBeCloseTo(30, 9)
      expect(t.battle.skillPoints).toBe(2)
    }
  })
})

describe('Rappa: Sealform', () => {
  it('Ultimate: 140 energy, 5 back, 3 Chroma Ink, no Skill or second Ultimate', () => {
    const t = setup()
    t.battle.party.setEnergy('rappa', 139)
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    expect(() => t.use('ultimate')).toThrow(/140 energy/)
    t.ult()
    expect(t.energy()).toBeCloseTo(5, 9)
    expect(t.read('chroma_ink')).toBe(3)
    expect(t.read('sealform')).toBe(true)
    t.battle.party.setEnergy('rappa', 140)
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    expect(t.me.actions.skill!.canUse()).toBe(false)
    expect(() => t.use('skill')).toThrow(/Sealform/)
  })

  it('takes its extra turn right after the action it was used in', () => {
    const t = setup({ speed: 200, cycles: 1 })
    const order: string[] = []
    t.battle.timeline.bus.on('turnStart', ({ unit }) => order.push(unit))
    // Rappa's first turn: she ends it with the Ultimate, then has the extra turn before anyone else.
    let used = false
    t.battle.timeline.bus.on('turnStart', ({ unit }) => {
      if (unit !== 'rappa' || used) return
      used = true
      t.ult()
    })
    t.battle.run()
    const first = order.indexOf('rappa')
    expect(order[first + 1]).toBe('rappa')
  })

  it('Enhanced Basic ATK: three instances, +20 energy, no Skill Point, one Ink, out after three', () => {
    const t = setup({ enemyCount: 3 })
    t.ult()
    t.use('basic', 'enemy2')
    const on = (enemy: string) => t.of('BASIC').filter((d) => d.enemy === enemy).map((d) => d.damage)
    expect(on('enemy2')).toEqual([1000, 1000, 1000])
    expect(on('enemy1')).toEqual([500, 500, 1000])
    expect(on('enemy3')).toEqual([500, 500, 1000])
    expect(t.actions.at(-1)!.action).toBe('enhanced_basic')
    expect(t.actions.at(-1)!.kind).toBe('basic')
    expect(t.energy()).toBeCloseTo(25, 9)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.read('chroma_ink')).toBe(2)
    t.use('basic')
    expect(t.read('sealform')).toBe(true)
    t.use('basic')
    expect(t.read('sealform')).toBe(false)
    expect(t.read('chroma_ink')).toBe(0)
    expect(t.me.actions.skill!.canUse()).toBe(true)
    // E0: no energy on leaving.
    expect(t.energy()).toBeCloseTo(65, 9)
  })

  it('E5: 108% / 54% / 108%', () => {
    const t = setup({ eidolon: 5, enemyCount: 3 })
    t.ult()
    t.use('basic', 'enemy2')
    expect(t.of('BASIC').filter((d) => d.enemy === 'enemy1').map((d) => d.damage)).toEqual([
      expect.closeTo(540, 9),
      expect.closeTo(540, 9),
      expect.closeTo(1080, 9),
    ])
  })

  it('E1: 20 energy on leaving Sealform, and 15% DEF ignore only inside it', () => {
    const t = setup({ eidolon: 1 })
    const pen = () => (t.me.attackerState('enemy1').injectedBuffs ?? []).filter((b) => b.stat === 'DEF_PEN').map((b) => b.value)
    expect(pen()).toEqual([])
    t.ult()
    expect(pen()).toEqual([0.15])
    for (let i = 0; i < 3; i += 1) t.use('basic')
    expect(t.energy()).toBeCloseTo(5 + 3 * 20 + 20, 9)
    expect(pen()).toEqual([])
  })

  it('Break Effect +30% (E5 34%) injected only in Sealform, and Fribbels\' own switches stay off', () => {
    for (const [eidolon, value] of [[0, 0.3], [5, 0.34]] as const) {
      const t = setup({ eidolon })
      expect(t.me.attackerState('enemy1').injectedBuffs).toBeUndefined()
      t.ult()
      const state = t.me.attackerState('enemy1')
      expect(state.injectedBuffs!.find((b) => b.stat === 'BREAK_EFFECT')!.value).toBeCloseTo(value, 9)
      expect(state.characterConditionals).toMatchObject({ sealformActive: false, chargeStacks: 0, e1DefPen: false, e4SpdBuff: false })
    }
  })

  it('E4: all allies +12% SPD while in Sealform', () => {
    const t = setup({ eidolon: 4 })
    const spd = (unit: string) => t.battle.timeline.modifiers.get(unit, E4_MODIFIER)?.spdPct
    expect(spd('ally')).toBeUndefined()
    t.ult()
    expect(spd('ally')).toBe(0.12)
    expect(spd('rappa')).toBe(0.12)
    expect(t.me.attackerState('enemy1').injectedBuffs!.find((b) => b.stat === 'SPD_PERCENT')!.value).toBe(0.12)
    expect(t.me.teammateState(t.battle.member('ally'), 'enemy1').characterConditionals!.e4SpdBuff).toBe(true)
    for (let i = 0; i < 3; i += 1) t.use('basic')
    expect(spd('ally')).toBeUndefined()
    expect(spd('rappa')).toBeUndefined()
    expect(t.me.teammateState(t.battle.member('ally'), 'enemy1').characterConditionals!.e4SpdBuff).toBe(false)
  })

  it('E4 reaches a memosprite that joins during Sealform, not before', () => {
    const t = setup({ eidolon: 4 })
    const join = () => t.battle.timeline.bus.emit('memospriteAdded', { unit: 'ally', owner: 'ally', at: 0 })
    join()
    expect(t.battle.timeline.modifiers.get('ally', E4_MODIFIER)).toBeUndefined()
    t.ult()
    t.battle.timeline.modifiers.remove('ally', E4_MODIFIER)
    join()
    expect(t.battle.timeline.modifiers.get('ally', E4_MODIFIER)?.spdPct).toBe(0.12)
  })

  it('E4 modifiers go when she is downed, and there are none below E4', () => {
    const t = setup({ eidolon: 4 })
    t.ult()
    t.battle.timeline.bus.emit('unitDowned', { unit: 'rappa', at: 0 })
    expect(t.battle.timeline.modifiers.get('ally', E4_MODIFIER)).toBeUndefined()
    expect(t.read('sealform')).toBe(false)
    const low = setup({ eidolon: 3 })
    low.ult()
    expect(low.battle.timeline.modifiers.get('ally', E4_MODIFIER)).toBeUndefined()
  })
})

describe('Rappa: toughness', () => {
  /** Toughness one Enhanced Basic ATK removes from each of three enemies, the middle one targeted. */
  function removed(o: Options) {
    const t = setup({ enemyCount: 3, ...o })
    t.ult()
    t.use('basic', 'enemy2')
    return ['enemy1', 'enemy2'].map((e) => (o.toughness ?? 100_000) - t.left(e))
  }

  it('Enhanced Basic ATK: 30 / 15 twice and 15 to all (the Talent adds 6), times 1.5 Weakness Break Efficiency', () => {
    const [adjacent, main] = removed({})
    expect(main).toBeCloseTo((30 + 30 + 15 + 6) * 1.5, 9)
    expect(adjacent).toBeCloseTo((15 + 15 + 15 + 6) * 1.5, 9)
  })

  it('adds the 50% to the efficiency she already has, not multiplies it', () => {
    const [, main] = removed({ wbe: 0.2 })
    expect(main).toBeCloseTo(81 * 1.7, 9)
  })

  it('half against an enemy without Imaginary weakness, the Talent\'s whole', () => {
    const [adjacent, main] = removed({ weaknesses: ['Fire'] })
    expect(main).toBeCloseTo((15 + 15 + 7.5 + 6) * 1.5, 9)
    expect(adjacent).toBeCloseTo((7.5 + 7.5 + 7.5 + 6) * 1.5, 9)
  })

  it('E2: the first two instances take 50% more from the target only', () => {
    const [adjacent, main] = removed({ eidolon: 2 })
    expect(main).toBeCloseTo((45 + 45 + 15 + 6) * 1.5, 9)
    expect(adjacent).toBeCloseTo((15 + 15 + 15 + 6) * 1.5, 9)
  })
})

describe('Rappa: Charge and the Talent', () => {
  it('a break by anyone gives 1 Charge, +1 and 10 energy from Sky High (elite enemies)', () => {
    const t = setup({ toughness: 30 })
    t.allyHit()
    expect(t.read('charge')).toBe(2)
    expect(t.energy()).toBeCloseTo(10, 9)
    const locked = setup({ toughness: 30, majors: [false, true, true] })
    locked.allyHit()
    expect(locked.read('charge')).toBe(1)
    expect(locked.energy()).toBeCloseTo(0, 9)
  })

  it('caps at 10; E6 starts with 5 and caps at 15', () => {
    const t = setup({ toughness: 30, enemyCount: 5 })
    for (let i = 0; i < 6; i += 1) t.battle.member('ally').instance.actions.basic!.use()
    expect(t.read('charge')).toBe(2)
    const six = setup({ eidolon: 6 })
    expect(six.read('charge')).toBe(0)
    six.me.onBattleStart!({ techniques: false })
    expect(six.read('charge')).toBe(5)
    const many = setup({ eidolon: 6 })
    for (let i = 0; i < 12; i += 1) many.battle.timeline.bus.emit('weaknessBroken', { enemy: 'enemy1', attacker: 'ally', element: 'Ice', at: 0, cycle: 1 })
    expect(many.read('charge')).toBe(15)
    const few = setup()
    for (let i = 0; i < 12; i += 1) few.battle.timeline.bus.emit('weaknessBroken', { enemy: 'enemy1', attacker: 'ally', element: 'Ice', at: 0, cycle: 1 })
    expect(few.read('charge')).toBe(10)
  })

  const breaks = (t: ReturnType<typeof setup>, times: number) => {
    for (let i = 0; i < times; i += 1) t.battle.timeline.bus.emit('weaknessBroken', { enemy: 'enemy1', attacker: 'ally', element: 'Ice', at: 0, cycle: 1 })
  }

  it('third instance: Break DMG of 60% + 50% per Charge (E3: 66% + 55%) to every enemy, 2 + Charge toughness, then 0 Charge', () => {
    for (const [eidolon, base, per] of [[0, 0.6, 0.5], [3, 0.66, 0.55]] as const) {
      const t = setup({ eidolon, enemyCount: 3, weaknesses: ['Fire'] })
      breaks(t, 2)
      expect(t.read('charge')).toBe(4)
      t.ult()
      t.use('basic', 'enemy2')
      expect(t.asked.map((a) => a.enemy)).toEqual(['enemy1', 'enemy2', 'enemy3'])
      for (const a of t.asked) expect(a.multiple).toBeCloseTo(base + 4 * per, 9)
      expect(t.read('charge')).toBe(0)
      // Adjacent: half toughness of 7.5 x 3 instances, the Talent's (2 + 4) x 3 whole.
      expect(100_000 - t.left('enemy1')).toBeCloseTo((22.5 + 18) * 1.5, 9)
    }
  })

  it('happens at 0 Charge too', () => {
    const t = setup()
    t.ult()
    t.use('basic')
    expect(t.asked.map((a) => a.multiple)).toEqual([expect.closeTo(0.6, 9)])
  })

  it('keeps for the next one the Charge from breaks by the third instance', () => {
    // 45 + 45 leaves 9 of the 99 for the third instance (22.5), which breaks.
    const t = setup({ toughness: 99 })
    breaks(t, 1)
    t.ult()
    t.use('basic')
    expect(t.asked[0]!.multiple).toBeCloseTo(0.6 + 2 * 0.5, 9)
    expect(t.read('charge')).toBe(2)
  })

  it('E6: 5 Charge after the third instance, on top of what it kept', () => {
    const t = setup({ eidolon: 6 })
    breaks(t, 1)
    t.ult()
    t.use('basic')
    expect(t.asked[0]!.multiple).toBeCloseTo(0.66 + 2 * 0.55, 9)
    expect(t.read('charge')).toBe(5)
  })

  it('refuses, saying what is missing, while the battle cannot price Break DMG', () => {
    const t = setup({ hook: false })
    t.ult()
    expect(() => t.use('basic')).toThrow(/dealBreakDamage/)
  })
})

describe('Rappa: Technique', () => {
  it('90 toughness whatever the weakness, 10 energy, Break DMG 200% to each and 180% to each neighbour', () => {
    const t = setup({ enemyCount: 3, weaknesses: ['Fire'], toughness: 300 })
    t.me.onBattleStart!({ techniques: true })
    expect(t.left('enemy1')).toBeCloseTo(210, 9)
    expect(t.energy()).toBeCloseTo(10, 9)
    const total = (enemy: string) => t.asked.filter((a) => a.enemy === enemy).reduce((sum, a) => sum + a.multiple, 0)
    expect(total('enemy1')).toBeCloseTo(2 + 1.8, 9)
    expect(total('enemy2')).toBeCloseTo(2 + 2 * 1.8, 9)
    expect(total('enemy3')).toBeCloseTo(2 + 1.8, 9)
  })

  it('nothing without techniques; refuses with them while there is no hook', () => {
    const t = setup({ toughness: 300 })
    t.me.onBattleStart!({ techniques: false })
    expect(t.left()).toBe(300)
    const bare = setup({ hook: false })
    expect(() => bare.me.onBattleStart!({ techniques: true })).toThrow(/Technique/)
    expect(bare.energy()).toBe(0)
  })
})

describe('Rappa: Super Break (Sea Echo)', () => {
  it('60% of each instance\'s toughness on an enemy already broken, the Talent\'s included', () => {
    const t = setup({ toughness: 30 })
    t.allyHit()
    expect(t.battle.enemies.isBroken('enemy1')).toBe(true)
    t.ult()
    t.use('basic')
    // 45, 45, 22.5 and the Talent's (2 + 2 Charge) x 3 x 1.5 = 18, at 60% of 3000 per 30.
    expect(t.damage('SUPER_BREAK')).toEqual([45, 45, 22.5, 18].map((x) => expect.closeTo((0.6 * SUPER_UNIT * x) / 30, 9)))
  })

  it('nothing from the instance that breaks, nothing on an unbroken enemy, nothing from a Basic ATK outside Sealform', () => {
    const t = setup({ toughness: 45 })
    t.ult()
    t.use('basic')
    expect(t.damage('SUPER_BREAK')).toEqual([45, 22.5, 18].map((x) => expect.closeTo((0.6 * SUPER_UNIT * x) / 30, 9)))
    const solid = setup()
    solid.ult()
    solid.use('basic')
    expect(solid.damage('SUPER_BREAK')).toEqual([])
    const outside = setup({ toughness: 30 })
    outside.allyHit()
    outside.use('basic')
    expect(outside.damage('SUPER_BREAK')).toEqual([])
  })

  it('needs the trace', () => {
    const t = setup({ toughness: 30, majors: [true, false, true] })
    t.allyHit()
    t.ult()
    t.use('basic')
    expect(t.damage('SUPER_BREAK')).toEqual([])
  })
})

describe('Rappa: Withered Leaf', () => {
  it('value: 2%, +1% per full 100 ATK above 2400, at most 8% more', () => {
    expect([0, 2400, 2499, 2500, 3199.9, 3200, 9000].map(witheredLeafValue)).toEqual(
      [0.02, 0.02, 0.02, 0.03, 0.09, 0.1, 0.1].map((v) => expect.closeTo(v, 9)),
    )
  })

  it('is on the break\'s own damage and lasts 2 of the enemy\'s turns, counted at their end', () => {
    // Nobody else acts, so nothing breaks the enemy again.
    const t = setup({ toughness: 30, cycles: 4, atk: 3000, speed: 1, allySpeed: 1 })
    const on = () => t.me.attackerState('enemy1').characterConditionals!.atkToBreakVulnerability
    expect(on()).toBe(false)
    // The break's own damage is priced with the enemy already broken and nothing applied yet: the switch must be on then.
    let atBreak: unknown
    const original = t.me.attackerState
    t.me.attackerState = (enemy) => {
      const state = original(enemy)
      if (t.battle.enemies.isBroken(enemy)) atBreak ??= state.characterConditionals!.atkToBreakVulnerability
      return state
    }
    t.use('basic')
    expect(atBreak).toBe(true)
    expect(on()).toBe(true)
    const modifier = () => t.battle.timeline.modifiers.get('enemy1', BREAK_VULNERABILITY)
    expect(modifier()!.debuff).toBeFalsy()
    const atStart: boolean[] = []
    t.battle.timeline.bus.on('turnStart', ({ unit }) => unit === 'enemy1' && atStart.push(modifier() !== undefined))
    const atAttack: boolean[] = []
    t.battle.timeline.bus.on('enemyAttack', () => atAttack.push(modifier() !== undefined))
    t.battle.run()
    // On through two of its turns, its second attack included, and gone by the third: counted at their end.
    expect(atStart.slice(0, 3)).toEqual([true, true, false])
    expect(atAttack.slice(0, 3)).toEqual([true, true, false])
    // Recovered and broken again: the new break's own damage has it too.
    atBreak = undefined
    expect(t.battle.enemies.isBroken('enemy1')).toBe(false)
    t.use('basic')
    expect(atBreak).toBe(true)
  })

  it('a teammate\'s own break has it too', () => {
    const t = setup({ toughness: 30, atk: 2900 })
    t.me.onBattleStart!({ techniques: false })
    let atBreak: unknown
    const original = t.me.teammateState
    t.me.teammateState = (attacker, enemy) => {
      const state = original(attacker, enemy)
      if (t.battle.enemies.isBroken(enemy)) atBreak ??= state.characterConditionals!.teammateBreakVulnerability
      return state
    }
    t.allyHit()
    expect(atBreak).toBeCloseTo(0.07, 9)
  })

  it('a teammate gets the value from Rappa\'s ATK as last read', () => {
    const t = setup({ toughness: 30, atk: 2900 })
    const value = () => t.me.teammateState(t.battle.member('ally'), 'enemy1').characterConditionals!.teammateBreakVulnerability
    expect(value()).toBe(0)
    t.allyHit()
    expect(value()).toBeCloseTo(0.07, 9)
  })

  it('needs the trace', () => {
    const t = setup({ toughness: 30, majors: [true, true, false] })
    t.allyHit()
    expect(t.battle.timeline.modifiers.get('enemy1', BREAK_VULNERABILITY)).toBeUndefined()
    expect(t.me.attackerState('enemy1').characterConditionals!.atkToBreakVulnerability).toBe(false)
  })
})

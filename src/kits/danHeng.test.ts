import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { idle, memberOf, noBuild, profile } from '../equipment/setTestKit'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { DanHeng, danHengScalings, PEN_CD, PEN_UP, SLOW_DEBUFF, SPD_BUFF } from './danHeng'
import type { Kit } from './kit'

/** A teammate: `buff` puts a modifier on Dan Heng, `heal` heals him, `slow` slows the primary, `noop` touches nothing of his. */
const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 0,
  create: (battle, self) => {
    const action = (run: () => void) => ({ kind: 'skill' as const, canUse: () => true, use: () => battle.performAction(self.key, 'x', 'skill', run) })
    return {
      actions: {
        basic: action(() => {}),
        buff: action(() => battle.timeline.modifiers.apply({ id: 'ally.buff', target: 'dh', source: self.key })),
        heal: action(() => battle.party.heal('dh', 10, self.key)),
        slow: action(() => battle.applyDebuff({ id: 'ally.slow', target: battle.primary, source: self.key, spdPct: -0.1 })),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

interface Options {
  eidolon?: number
  maxHp?: number
  critRate?: number
  damage?: number
  levels?: LevelView
  skillPoints?: number
  techniques?: boolean
  overrides?: Partial<BattleSetup>
}

const TURN_CYCLES = 8

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const kernel: DamageKernel = {
    actionDamage() {
      const hit = [{ damage: options.damage ?? 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, BREAK: [{ damage: 0 }] }, { ...ZERO_STATS, CR: options.critRate ?? 0.5 })
    },
  }
  const dh: MemberSetup = {
    ...memberOf('dh', DanHeng, undefined, { maxHp: options.maxHp ?? 1_000_000_000, baseSpd: 110 }),
    eidolon,
    ...(options.levels && { levels: options.levels }),
    kernel: { unit: { characterId: '1002', lightConeId: '21003', eidolon, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [dh, memberOf('ally', ally, undefined, { baseSpd: 50 })],
    policy: [idle('dh'), idle('ally')],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: TURN_CYCLES,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel,
    ...options.overrides,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: options.techniques ?? false })

  const me = battle.member('dh').instance
  const attacks: { ability: string, parts: readonly HitPart[] }[] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('attackResolved', (a) => attacks.push({ ability: a.ability, parts: a.parts }))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  const use = (name: string, target?: string) => me.actions[name]!.use(target)
  const friend = (name: string) => battle.member('ally').instance.actions[name]!.use()
  const state = () => me.attackerState(battle.primary)
  const flags = () => state().characterConditionals!
  const read = (name: string) => me.quantities![name]!()
  const mod = (name: string) => battle.timeline.modifiers.get('dh', `${name}:dh`)
  const slow = () => battle.timeline.modifiers.get(battle.primary, `${SLOW_DEBUFF}:dh`)
  const ult = () => {
    battle.party.setEnergy('dh', 100)
    use('ultimate')
  }
  /** Runs the battle and reads `read` at the start of each of Dan Heng's turns; `first` runs in the first one before his Basic ATK. */
  const turns = <T>(take: () => T, first: () => void = () => {}) => {
    const seen: T[] = []
    const basic = me.actions.basic!
    const original = basic.use.bind(basic)
    basic.use = (target) => {
      seen.push(take())
      if (seen.length === 1) first()
      original(target)
    }
    battle.run()
    return seen
  }
  return { battle, me, attacks, actions, use, friend, state, flags, read, mod, slow, ult, turns }
}

const part = (p: HitPart) => p as Extract<HitPart, { shape: 'single' }>

describe('abilities', () => {
  it.each([[0, 1, 2.6, 4, 1.2], [3, 1.1, 2.86, 4, 1.2], [5, 1.1, 2.86, 4.32, 1.296]] as const)('E%i multiples', (eidolon, basic, skill, ult, slowed) => {
    expect(danHengScalings(eidolon)).toMatchObject({ basic, skill, ult, ultSlowed: slowed })
    const b = setup({ eidolon })
    b.use('basic')
    b.use('skill')
    b.ult()
    expect(b.attacks.map((a) => a.ability)).toEqual(['BASIC', 'SKILL', 'ULT'])
    expect(part(b.attacks[0]!.parts[0]!)).toMatchObject({ scaling: expect.closeTo(basic, 10), toughness: 30 })
    expect(part(b.attacks[1]!.parts[0]!)).toMatchObject({ scaling: expect.closeTo(skill, 10), toughness: 60 })
    expect(part(b.attacks[2]!.parts[0]!)).toMatchObject({ scaling: expect.closeTo(ult, 10), toughness: 90 })
    expect(part(b.attacks[2]!.parts[1]!).scaling).toBeCloseTo(slowed, 10)
    expect(b.attacks[2]!.parts[1]!.toughness).toBeUndefined()
  })

  it('Skill Points and energy: Basic +1 / +20, Skill -1 / +30, Ultimate +5', () => {
    const b = setup({ skillPoints: 2 })
    const energy = () => b.battle.party.get('dh').energy
    b.use('basic')
    expect([b.battle.skillPoints, energy()]).toEqual([3, 20])
    b.use('skill')
    expect([b.battle.skillPoints, energy()]).toEqual([2, 50])
    b.ult()
    expect(energy()).toBe(5)
  })

  it('the Skill needs a Skill Point, the Ultimate 100 energy', () => {
    const b = setup({ skillPoints: 0 })
    expect(b.me.actions.skill!.canUse()).toBe(false)
    b.battle.party.setEnergy('dh', 99)
    expect(b.me.actions.ultimate!.canUse()).toBe(false)
    b.battle.party.setEnergy('dh', 100)
    expect(b.me.actions.ultimate!.canUse()).toBe(true)
  })

  it('a target must be an enemy', () => {
    expect(() => setup().use('basic', 'ally')).toThrow(/not an enemy/)
  })
})

describe('the Skill slow', () => {
  it('is there with the chance one of 4 hits CRIT, 12% for 2 turns', () => {
    const b = setup({ critRate: 0.5 })
    b.use('skill')
    expect(b.slow()).toMatchObject({ spdPct: -0.12, debuff: true, duration: { turns: 2, tick: 'turnEnd' } })
    expect(b.slow()!.chance).toBeCloseTo(1 - 0.5 ** 4, 12)
  })

  it('E6: 20%; never without CRIT Rate; never more than certain', () => {
    const e6 = setup({ eidolon: 6, critRate: 1.3 })
    e6.use('skill')
    expect(e6.slow()!.spdPct).toBeCloseTo(-0.2, 12)
    expect(e6.slow()!.chance).toBe(1)
    const none = setup({ critRate: 0 })
    none.use('skill')
    expect(none.slow()).toBeUndefined()
  })

  it('the Skill itself does not see its own slow', () => {
    const b = setup({ critRate: 1 })
    const seen: boolean[] = []
    b.battle.timeline.bus.on('damageDealt', () => seen.push(b.slow() !== undefined))
    b.use('skill')
    expect(seen).toEqual([false])
  })

  it('the Ultimate extra multiple follows the chance the target is Slowed, by anyone', () => {
    const b = setup({ critRate: 0.5 })
    b.ult()
    expect(b.attacks.at(-1)!.parts[1]!.worldWeight!()).toBe(0)
    b.use('skill')
    b.ult()
    expect(b.attacks.at(-1)!.parts[1]!.worldWeight!()).toBeCloseTo(0.9375, 12)
    b.friend('slow')
    b.ult()
    expect(b.attacks.at(-1)!.parts[1]!.worldWeight!()).toBe(1)
  })

  it('trace 3: the Basic ATK switch is on only against a Slowed target, and not when the trace is locked', () => {
    const b = setup()
    expect(b.flags().enemySlowed).toBe(false)
    b.friend('slow')
    expect(b.flags().enemySlowed).toBe(true)
    const locked = setup({ levels: view((l) => { l.majorTraces[2] = false }) })
    locked.friend('slow')
    expect(locked.flags().enemySlowed).toBe(false)
  })
})

describe('the Talent', () => {
  it.each(['buff', 'heal'])('an ally targeting him (%s) readies the RES PEN for one attack', (how) => {
    const b = setup()
    b.battle.party.takeDamage('dh', 100, 'enemy1')
    expect(b.flags().talentPenBuff).toBe(false)
    b.friend(how)
    expect(b.flags().talentPenBuff).toBe(true)
    expect(b.read('talent_ready')).toBe(true)
    const seen: boolean[] = []
    b.battle.timeline.bus.on('damageDealt', () => seen.push(b.flags().talentPenBuff as boolean))
    b.use('basic')
    expect(seen).toEqual([true])
    expect(b.flags().talentPenBuff).toBe(false)
    expect(b.read('talent_cooldown')).toBe(2)
  })

  it('his own modifiers do not count, and nothing does during the cooldown', () => {
    const b = setup()
    b.use('basic')
    expect(b.mod(PEN_UP)).toBeUndefined()
    b.friend('buff')
    b.use('skill')
    b.friend('buff')
    expect(b.mod(PEN_UP)).toBeUndefined()
  })

  it('cooldown after a Basic ATK on his turn does not count that turn; E2 takes a turn off', () => {
    for (const [eidolon, expected] of [[0, [false, true, true, false]], [2, [false, true, false, false]]] as const) {
      const b = setup({ eidolon })
      b.friend('buff')
      expect(b.turns(() => b.mod(PEN_CD) !== undefined).slice(0, 4)).toEqual(expected)
    }
  })

  it('cooldown after an Ultimate counts the turn it is used in', () => {
    const b = setup()
    b.friend('buff')
    b.ult()
    expect(b.mod(PEN_CD)!.duration).toMatchObject({ turns: 2, tick: 'turnEnd', countApplicationTurn: true })
    const c = setup()
    c.friend('buff')
    c.use('skill')
    expect(c.mod(PEN_CD)!.duration).toMatchObject({ countApplicationTurn: false })
  })
})

describe('traces', () => {
  it('trace 1: aggro -50% at 50% HP or less, back above it', () => {
    const b = setup({ maxHp: 1000 })
    const base = b.battle.party.aggro('dh')
    b.battle.party.takeDamage('dh', 499, 'enemy1')
    expect(b.battle.party.aggro('dh')).toBeCloseTo(base, 10)
    b.battle.party.takeDamage('dh', 1, 'enemy1')
    expect(b.battle.party.aggro('dh')).toBeCloseTo(base / 2, 10)
    b.battle.party.heal('dh', 1, 'ally')
    expect(b.battle.party.aggro('dh')).toBeCloseTo(base, 10)
    const locked = setup({ levels: view((l) => { l.majorTraces[0] = false }), maxHp: 1000 })
    locked.battle.party.takeDamage('dh', 900, 'enemy1')
    expect(locked.battle.party.aggro('dh')).toBeCloseTo(base, 10)
  })

  it('trace 2: after an attack, 20% SPD at chance 0.5 for 2 turns, Fribbels\' switch off', () => {
    for (const attack of ['basic', 'skill', 'ultimate']) {
      const b = setup()
      if (attack === 'ultimate') b.ult()
      else b.use(attack)
      expect(b.mod(SPD_BUFF)).toMatchObject({ spdPct: 0.2, chance: 0.5, duration: { turns: 2, tick: 'turnEnd' } })
      expect(b.flags().spdBuff).toBe(false)
    }
    const locked = setup({ levels: view((l) => { l.majorTraces[1] = false }) })
    locked.use('basic')
    expect(locked.mod(SPD_BUFF)).toBeUndefined()
  })
})

describe('E1 and the technique', () => {
  it('E1 is on at 50% enemy HP or more', () => {
    const full = setup({ eidolon: 1 })
    expect(full.flags().e1EnemyHp50).toBe(true)
    expect(setup().flags().e1EnemyHp50).toBe(false)
    const hp = full.battle.enemyHp('enemy1').max
    const b = setup({ eidolon: 1, damage: hp * 0.5 })
    b.use('basic')
    expect(b.flags().e1EnemyHp50).toBe(true)
    b.use('basic')
    expect(b.flags().e1EnemyHp50).toBe(false)
  })

  it('technique: ATK +40% for 3 turns', () => {
    const b = setup({ techniques: true })
    expect(b.state().injectedBuffs).toEqual([expect.objectContaining({ stat: 'ATK_PERCENT', value: 0.4 })])
    expect(b.turns(() => b.read('technique')).slice(0, 4)).toEqual([true, true, true, false])
    expect(setup().state().injectedBuffs).toEqual([])
  })
})

const view = (change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1002', 0)!
  const levels = maxLevels(table, 0)
  change(levels)
  return new LevelView(table, levels, 0)
}

describe('levels below the maximum', () => {
  it('multiples scale by the level table and the RES PEN is corrected', () => {
    const b = setup({ levels: view((l) => Object.assign(l.abilities, { basic: 5, skill: 9, ult: 9, talent: 9 })) })
    b.use('basic')
    b.use('skill')
    b.ult()
    expect(part(b.attacks[0]!.parts[0]!).scaling).toBeCloseTo(0.9, 10)
    expect(part(b.attacks[1]!.parts[0]!).scaling).toBeCloseTo(2.4375, 10)
    expect(part(b.attacks[2]!.parts[0]!).scaling).toBeCloseTo(3.8, 10)
    expect(part(b.attacks[2]!.parts[1]!).scaling).toBeCloseTo(1.14, 10)
    b.friend('buff')
    // Talent 9: 33.75% against 36%.
    expect(b.state().injectedBuffs).toEqual([expect.objectContaining({ stat: 'RES_PEN', value: expect.closeTo(-0.0225, 10) })])
  })
})

import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels, type MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import { TheDahlia, theDahliaScalings } from './theDahlia'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Super Break price for 30 toughness at 100%: against a broken enemy, and x0.9 against one that is not. */
const BROKEN = 3000
const UNBROKEN = 2700

interface Stats { be: Record<string, number>, wbe: number }

/** 1,000 damage per 100%. Dahlia's hits are built as Fribbels builds them; everyone else hits for 100%. */
function makeKernel(stats: Stats, requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = (scaling: number) => [{ damage: 1000 * scaling, scaling }]
      const s = theDahliaScalings(request.attacker.eidolon)
      const dahlia = request.attacker.characterId === '1321'
      const price = request.enemy?.weaknessBroken === true ? BROKEN : UNBROKEN
      return fakeResult(
        {
          BASIC: hit(dahlia ? s.basic : 1),
          SKILL: hit(dahlia ? s.skill : 1),
          ULT: hit(dahlia ? s.ult : 1),
          FUA: hit(dahlia ? s.fua : 1),
          BREAK: [{ damage: 100, scaling: 1 }],
          ...(request.superBreak && { SUPER_BREAK: [{ damage: price, scaling: 1 }] }),
        },
        {
          ...ZERO_STATS,
          BE: (stats.be[request.attacker.characterId] ?? 0) + (dahlia && request.attacker.characterConditionals?.zoneActive === true ? 1 : 0),
          breakEfficiency: stats.wbe,
        },
      )
    },
  }
}

/** An ally with a Basic ATK, a Follow-Up and a trigger, each one hit of 30 toughness; `implant` also leaves a weakness implant. */
const ally = (id: string, element: Kit['element'] = 'Lightning', maxEnergy = 100): Kit => ({
  characterId: id,
  path: 'Destruction',
  element,
  maxEnergy,
  create: (battle, self) => {
    const strike = (action: string, kind: 'basic' | 'followUp' | 'trigger', implant = false) => ({
      kind: 'basic' as const,
      canUse: () => true,
      use: () => battle.performAction(self.key, action, kind, () => {
        if (implant) {
          battle.applyDebuff({ id: 'silver_wolf.skill_res:' + self.key, target: battle.primary, source: self.key, duration: { turns: 2, tick: 'turnEnd' } })
        }
        battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
      }),
    })
    return {
      actions: { basic: strike('basic', 'basic'), follow: strike('follow', 'followUp'), poke: strike('poke', 'trigger'), implant: strike('implant', 'basic', true) },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const member = (key: string, kit: Kit, characterId: string, eidolon = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: '20000', eidolon, superimposition: 5 }, build: noBuild },
})

interface Options {
  eidolon?: number
  enemyCount?: number
  toughness?: number
  wbe?: number
  weaknesses?: 'all' | Array<'Fire' | 'Lightning' | 'Ice'>
  techniques?: boolean
  start?: boolean
  energy?: number
  elementA?: Kit['element']
  levels?: { abilities?: MemberLevels['abilities'], majorTraces?: [boolean, boolean, boolean] }
}

function setup(options: Options = {}) {
  const { eidolon = 0, levels } = options
  const stats: Stats = { be: { '1321': 1.5, a: 2, b: 1 }, wbe: options.wbe ?? 0 }
  const table = loadLevelTable('1321', 0)
  const dahlia: MemberSetup = {
    ...member('dahlia', TheDahlia, '1321', eidolon),
    ...(levels && { levels: new LevelView(table!, { ...maxLevels(table!, eidolon), ...levels } as MemberLevels, eidolon) }),
  }
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [dahlia, member('a', ally('a', options.elementA), 'a'), member('b', ally('b'), 'b')],
    policy: ['dahlia', 'a', 'b'].map((unit) => ({ unit, use: 'basic' as const, when: [] })),
    profile: { ...profile, toughness: options.toughness ?? 100_000 },
    enemyCount: options.enemyCount ?? 1,
    weaknesses: options.weaknesses ?? 'all',
    cycles: 3,
    start: { energy: options.energy ?? 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(stats, requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (d) => actions.push(d))
  const kit = battle.member('dahlia').instance
  if (options.start !== false) kit.onBattleStart!({ techniques: options.techniques ?? false })
  const use = (action: string, who = 'dahlia') => battle.member(who).instance.actions[action]!.use()
  const ult = () => {
    battle.party.setEnergy('dahlia', 130)
    use('ultimate')
  }
  let serial = 1000
  const turnEnd = (unit: UnitId = 'dahlia') => {
    const turn = { unit, serial: serial++ } as EngineEvents['turnEnd']
    battle.timeline.modifiers.tick(turn, 'turnEnd')
    battle.timeline.bus.emit('turnEnd', turn)
  }
  const energy = (who = 'dahlia') => battle.party.get(who).energy
  const ids = battle.enemies.ids
  const on = (unit: UnitId) => battle.timeline.modifiers.on(unit).map((m) => m.id)
  const get = (unit: UnitId, id: string) => battle.timeline.modifiers.get(unit, id)
  const of = (ability: string, who?: string) => dealt.filter((d) => d.ability === ability && (who === undefined || d.attacker === who))
  const sum = (ability: string, who?: string) => Number(of(ability, who).reduce((total, d) => total + d.damage, 0).toFixed(6))
  const followUps = () => actions.filter((x) => x.action === 'follow_up').length
  const quantity = (name: string) => kit.quantities![name]!()
  const own = () => kit.attackerState(battle.primary).characterConditionals!
  /** What Dahlia gives `attacker` as a teammate, now. */
  const given = (attacker: string) => kit.teammateState(battle.member(attacker), battle.primary)
  const mate = (attacker: string) => given(attacker).characterConditionals!
  const clear = () => dealt.splice(0)
  return { battle, stats, requests, dealt, actions, use, ult, turnEnd, energy, ids, on, get, of, sum, followUps, quantity, own, given, mate, clear }
}

describe('The Dahlia: numbers from the in-game text', () => {
  it('by eidolon: E3 raises the Ultimate and Basic ATK, E5 the Skill and Talent', () => {
    const e0 = { basic: 1, skill: 1.6, ult: 3, defDown: 0.18, fua: 0.3, fuaSuperBreak: 2, dancerSuperBreak: 0.6 }
    expect(theDahliaScalings(0)).toEqual(e0)
    expect(theDahliaScalings(2)).toEqual(e0)
    expect(theDahliaScalings(3)).toEqual({ ...e0, basic: 1.1, ult: 3.24, defDown: 0.2 })
    expect(theDahliaScalings(5)).toEqual({ ...e0, basic: 1.1, ult: 3.24, defDown: 0.2, skill: 1.76, fua: 0.33, fuaSuperBreak: 2.2, dancerSuperBreak: 0.66 })
  })

  it('is a Nihility Fire character with 130 energy', () => {
    expect(TheDahlia).toMatchObject({ characterId: '1321', path: 'Nihility', element: 'Fire', maxEnergy: 130, abilityVersions: [0] })
  })
})

describe('The Dahlia: actions', () => {
  it('starts with 35 energy. Basic ATK +20 and 1 SP, 100%. Skill +30, -1 SP, 160% to the target and both neighbours', () => {
    const t = setup({ enemyCount: 3 })
    expect(t.energy()).toBe(35)
    t.use('basic')
    expect([t.energy(), t.battle.skillPoints, t.sum('BASIC')]).toEqual([55, 4, 1000])
    t.use('skill')
    expect([t.energy(), t.battle.skillPoints]).toEqual([85, 3])
    expect(t.of('SKILL').map((d) => d.scaling).every((s) => Math.abs(s - 1.6) < 1e-9)).toBe(true)
    expect(t.of('SKILL').length).toBeGreaterThanOrEqual(2)
  })

  it('needs a Skill Point for the Skill and 130 energy for the Ultimate', () => {
    const t = setup()
    const actions = t.battle.member('dahlia').instance.actions
    t.battle.party.setEnergy('dahlia', 129)
    expect(actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('dahlia', 130)
    expect(actions.ultimate!.canUse()).toBe(true)
    t.battle.spendSkillPoints(3)
    expect(actions.skill!.canUse()).toBe(false)
  })

  it('Ultimate: costs 130, +5, 300% split over the enemies, and Wilt on each for 4 turns before the hit', () => {
    const t = setup({ enemyCount: 3 })
    t.ult()
    // 5 after the Ultimate, then B3: 10% of 130.
    expect(t.energy()).toBe(18)
    expect(t.sum('ULT')).toBe(3000)
    expect(t.of('ULT')).toHaveLength(3)
    for (const enemy of t.ids) expect(t.get(enemy, 'theDahlia.wilt:dahlia')).toMatchObject({ debuff: true, turnsLeft: 4 })
    expect(t.own()).toMatchObject({ ultDefPen: true })
  })

  it('a lower Ultimate level takes DEF_PEN back from Fribbels\' maximum only while Wilt is on', () => {
    const t = setup({ levels: { abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } } })
    const def = () => t.given('a').injectedBuffs?.find((x) => x.label === 'The Dahlia Wilt DEF (level)')
    expect(def()).toBeUndefined()
    t.ult()
    const wilt = def()!
    expect(wilt.stat).toBe('DEF_PEN')
    expect(wilt.value).toBeLessThan(0)
  })
})

describe('The Dahlia: the Zone', () => {
  it('lasts 3 of her turns, counted at the start of each', () => {
    const t = setup()
    t.use('skill')
    expect(t.quantity('zone_turns_left')).toBe(3)
    const left: unknown[] = []
    t.battle.timeline.bus.on('turnEnd', (turn) => turn.unit === 'dahlia' && left.push(t.quantity('zone_turns_left')))
    t.battle.run()
    expect(left.slice(0, 3)).toEqual([2, 1, 0])
  })

  it('is on the enemies before the Skill\'s own hit: Super Break from an unbroken enemy at once', () => {
    const t = setup()
    t.use('skill')
    // Dance Partner, 60% of 2700 for 30 toughness.
    expect(t.sum('SUPER_BREAK', 'dahlia')).toBe(UNBROKEN * 0.6)
    expect(t.own()).toMatchObject({ zoneActive: true })
  })

  it('without it an unbroken enemy gives nothing', () => {
    const t = setup()
    t.use('basic')
    t.use('basic', 'a')
    expect(t.of('SUPER_BREAK', 'a')).toEqual([])
    expect(t.of('SUPER_BREAK', 'dahlia')).toEqual([])
    expect(t.own()).toMatchObject({ zoneActive: false, superBreakDmg: false })
  })

  it('the Technique deploys it at battle start, and not without', () => {
    expect(setup({ techniques: true }).quantity('zone')).toBe(true)
    expect(setup().quantity('zone')).toBe(false)
  })

  it('goes with her when she is downed, and so do the partner\'s Super Break and the Follow-Up', () => {
    const t = setup({ techniques: true })
    t.battle.party.takeDamage('dahlia', 1e9, t.ids[0]!)
    expect(t.battle.timeline.modifiers.get('dahlia', 'theDahlia.zone:dahlia')).toBeUndefined()
    t.use('basic', 'a')
    expect(t.of('SUPER_BREAK')).toEqual([])
    expect(t.followUps()).toBe(0)
  })
})

describe('The Dahlia: Dance Partners', () => {
  it('the partner is the highest-BE teammate: its broken toughness converts at 60%; the other ally gets nothing', () => {
    const t = setup({ toughness: 30 })
    t.use('basic', 'b')
    expect(t.battle.enemies.isBroken(t.ids[0]!)).toBe(true)
    t.clear()
    t.use('poke', 'b')
    expect(t.of('SUPER_BREAK')).toEqual([])
    t.use('poke', 'a')
    expect(t.sum('SUPER_BREAK', 'a')).toBe(BROKEN * 0.6)
  })

  it('a replacement is chosen when the partner is downed', () => {
    const t = setup()
    t.battle.party.takeDamage('a', 1e9, t.ids[0]!)
    t.use('basic', 'b')
    expect(t.followUps()).toBe(1)
  })

  it('the conditionals: partner and her are dancers, the third is not', () => {
    const t = setup()
    t.use('poke', 'a')
    expect(t.mate('a')).toMatchObject({ dancePartner: true, beConversion: false, superBreakDmg: false })
    t.use('poke', 'b')
    expect(t.mate('b')).toMatchObject({ dancePartner: false })
  })
})

describe('The Dahlia: a summon is not a character', () => {
  it('a partner\'s summon neither converts to Super Break nor triggers the Follow-Up', () => {
    const t = setup({ techniques: true })
    const seen: Array<[number, number]> = []
    t.battle.addSummon({
      id: 'a.summon',
      owner: 'a',
      baseSpd: 1000,
      takeTurn: () => {
        const before = [t.of('SUPER_BREAK', 'a').length, t.followUps()] as const
        t.battle.performAction('a', 'summon', 'followUp', () =>
          t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] }))
        seen.push([t.of('SUPER_BREAK', 'a').length - before[0], t.followUps() - before[1]])
      },
    })
    t.battle.run()
    expect(seen[0]).toEqual([0, 0])
  })
})

describe('The Dahlia: a memosprite is not a Dance Partner', () => {
  it('the partner\'s memosprite neither converts to Super Break nor triggers the Follow-Up', () => {
    const t = setup({ techniques: true })
    t.battle.addMemosprite({ id: 'a.pet', owner: 'a', name: 'pet', maxHp: 1, baseAggro: 1, takeTurn: () => {} })
    t.battle.performAction('a.pet', 'x', 'skill', () =>
      t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] }))
    expect(t.of('SUPER_BREAK')).toEqual([])
    expect(t.followUps()).toBe(0)
  })
})

describe('The Dahlia: Follow-Up ATK', () => {
  it('after the partner attacks: 5 hits of 30%, +10 energy, a Follow-Up; not after another ally', () => {
    const t = setup({ enemyCount: 3 })
    t.use('basic', 'b')
    expect(t.followUps()).toBe(0)
    t.use('basic', 'a')
    expect(t.followUps()).toBe(1)
    expect(t.actions.find((x) => x.action === 'follow_up')!.kind).toBe('followUp')
    expect(t.sum('FUA')).toBe(5 * 300)
    expect(t.energy()).toBe(45)
  })

  it('not after a trigger, which is no attack', () => {
    const t = setup()
    t.use('poke', 'a')
    expect(t.followUps()).toBe(0)
  })

  it('once until the end of HER turn', () => {
    const t = setup()
    t.use('basic', 'a')
    t.use('follow', 'a')
    t.turnEnd('a')
    t.use('basic', 'a')
    expect(t.followUps()).toBe(1)
    expect(t.quantity('follow_up_ready')).toBe(false)
    t.turnEnd('dahlia')
    expect(t.quantity('follow_up_ready')).toBe(true)
    t.use('follow', 'a')
    expect(t.followUps()).toBe(2)
  })

  it('each hit that lands on a broken enemy deals 200% Super Break, and the whole Follow-Up 60% on top', () => {
    const t = setup({ toughness: 30 })
    t.use('basic', 'a')
    // The ally's own hit broke the enemy; the Follow-Up's 5 x 9 = 45 toughness is all on a broken one.
    expect(t.sum('SUPER_BREAK', 'dahlia')).toBe(BROKEN * (5 * 2 * 9 / 30 + 0.6 * 45 / 30))
  })

  it('in the Zone, on an unbroken enemy, with Break Efficiency in the toughness', () => {
    const t = setup({ techniques: true, wbe: 0.5 })
    t.use('basic', 'a')
    expect(t.sum('SUPER_BREAK', 'dahlia')).toBeCloseTo(UNBROKEN * (5 * 2 * 13.5 / 30 + 0.6 * 67.5 / 30), 6)
  })

  it('B2: 1 Skill Point on the 1st and 3rd Follow-Up, none on the 2nd, none with the trace locked', () => {
    const t = setup()
    const points: number[] = []
    for (let i = 0; i < 3; i++) {
      t.use('poke', 'b')
      t.battle.spendSkillPoints(t.battle.skillPoints - 1)
      t.use('follow', 'a')
      points.push(t.battle.skillPoints)
      t.turnEnd()
    }
    // Each time: 1 left, the ally's action gives nothing, the Follow-Up gives 1 on odd uses.
    expect(points).toEqual([2, 1, 2])
    const locked = setup({ levels: { majorTraces: [true, false, true] } })
    locked.use('basic', 'a')
    expect(locked.battle.skillPoints).toBe(3)
  })
})

describe('The Dahlia: B1, Yet Another Funeral', () => {
  const buff = 'theDahlia.break_effect:dahlia'
  const value = (t: ReturnType<typeof setup>, who: string) => {
    return t.given(who).injectedBuffs!.filter((x) => x.label === 'The Dahlia Yet Another Funeral').map((x) => [x.stat, Number(x.value.toFixed(6))])
  }

  it('at battle start: 24% of her Break Effect + 50% for everyone else, 1 turn', () => {
    const t = setup()
    // 0.24 x 1.5 + 0.5.
    expect(value(t, 'a')).toEqual([['BREAK_EFFECT', 0.86], ['UNCONVERTIBLE_BREAK_EFFECT', 0.86]])
    expect(value(t, 'b')).toEqual(value(t, 'a'))
    expect(t.get('a', buff)!.turnsLeft).toBe(1)
    expect(t.on('dahlia')).not.toContain(buff)
    t.turnEnd('a')
    expect(value(t, 'a')).toEqual([])
    expect(value(t, 'b')).toHaveLength(2)
  })

  it('again for 3 turns when a teammate heals or shields her, with her Break Effect then; once per turn', () => {
    const t = setup()
    const heal = (unit: string, source: string) => t.battle.timeline.bus.emit('healed', { unit, amount: 1, overheal: 0, source })
    // With the Zone up her Break Effect is 2.5.
    t.use('skill')
    heal('a', 'b')
    heal('dahlia', 'dahlia')
    expect(t.get('a', buff)!.turnsLeft).toBe(1)
    heal('dahlia', 'b')
    expect(t.get('a', buff)!.turnsLeft).toBe(3)
    expect(value(t, 'a')![0]).toEqual(['BREAK_EFFECT', 1.1])
    t.battle.timeline.modifiers.remove('dahlia', 'theDahlia.zone:dahlia')
    heal('dahlia', 'b')
    expect(value(t, 'a')![0]).toEqual(['BREAK_EFFECT', 1.1])
    t.turnEnd('b')
    t.battle.timeline.bus.emit('shieldGranted', { unit: 'dahlia', key: 's', amount: 1, previous: 0, source: 'a' })
    expect(value(t, 'a')![0]).toEqual(['BREAK_EFFECT', 0.86])
  })

  it('nothing with the trace locked', () => {
    const t = setup({ levels: { majorTraces: [false, true, true] } })
    expect(value(t, 'a')).toEqual([])
  })
})

describe('The Dahlia: B3, Outgrow the Old', () => {
  const spd = 'theDahlia.spd:dahlia'

  it('whoever implants a Weakness gets SPD +30% for 2 turns; other debuffs give nothing', () => {
    const t = setup()
    t.battle.applyDebuff({ id: 'other', target: t.ids[0]!, source: 'b' })
    expect(t.on('b')).not.toContain(spd)
    t.use('implant', 'b')
    expect(t.get('b', spd)).toMatchObject({ spdPct: 0.3, turnsLeft: 2 })
    expect(t.on('dahlia')).not.toContain(spd)
    expect(t.mate('b')).toMatchObject({ spdBuff: true })
  })

  it('a Fire implanter takes 20 fixed toughness off the implanted enemies afterwards, not raised by Break Efficiency', () => {
    const t = setup({ enemyCount: 3, wbe: 0.5 })
    t.ult()
    // 60 x 1.5 from the Ultimate, then 20 flat.
    for (const enemy of t.ids) expect(t.battle.enemies.toughness(enemy)).toBeCloseTo(100_000 - 90 - 20, 6)
    expect(t.get('dahlia', spd)).toBeDefined()
  })

  it('it is no attack: no Super Break even in the Zone', () => {
    const t = setup({ techniques: true })
    t.ult()
    // Only the Ultimate's own 60 toughness converts.
    expect(t.sum('SUPER_BREAK', 'dahlia')).toBe(UNBROKEN * 0.6 * 2)
  })

  it('a non-Fire implanter takes no toughness and no energy', () => {
    const t = setup()
    t.use('implant', 'b')
    expect(t.battle.enemies.toughness(t.ids[0]!)).toBe(100_000 - 30)
    expect(t.energy('b')).toBe(0)
  })

  it('a Fire implanter regenerates 10% of max energy, up to 50% of it', () => {
    const t = setup({ elementA: 'Fire' })
    t.use('implant', 'a')
    expect(t.energy('a')).toBe(10)
    t.battle.party.setEnergy('a', 45)
    t.use('implant', 'a')
    expect(t.energy('a')).toBe(50)
    t.battle.party.setEnergy('a', 60)
    t.use('implant', 'a')
    expect(t.energy('a')).toBe(60)
  })

  it('nothing with the trace locked', () => {
    const t = setup({ levels: { majorTraces: [true, true, false] } })
    t.ult()
    expect(t.energy()).toBe(5)
    expect(t.on('dahlia')).not.toContain(spd)
    expect(t.battle.enemies.toughness(t.ids[0]!)).toBe(100_000 - 60)
  })
})

describe('The Dahlia: weaknesses', () => {
  it('refuses the Ultimate when the scenario\'s list lacks a Dance Partner\'s element', () => {
    const t = setup({ weaknesses: ['Fire'] })
    expect(() => t.ult()).toThrow(/NOT MODELLED.*Lightning/)
    expect(() => setup({ weaknesses: ['Lightning'] }).ult()).toThrow(/Fire/)
    expect(() => setup({ weaknesses: ['Fire', 'Lightning'] }).ult()).not.toThrow()
  })

  it('E2 refuses at battle start', () => {
    expect(() => setup({ weaknesses: ['Fire'], eidolon: 2 })).toThrow('NOT MODELLED')
    expect(() => setup({ weaknesses: ['Fire'], eidolon: 1 })).not.toThrow()
  })
})

describe('The Dahlia: eidolons', () => {
  it('E1: every ally converts at 60%, partners at 40 points more', () => {
    const t = setup({ eidolon: 1, toughness: 30 })
    t.use('poke', 'b')
    t.clear()
    t.use('poke', 'b')
    expect(t.sum('SUPER_BREAK', 'b')).toBe(BROKEN * 0.6)
    t.use('poke', 'a')
    expect(t.sum('SUPER_BREAK', 'a')).toBe(BROKEN * 1.0)
  })

  it('E1: after a partner\'s attack 25% of max toughness, once per enemy, whatever its weaknesses; not for another ally', () => {
    const t = setup({ eidolon: 1, toughness: 1000, wbe: 0.5 })
    const left = () => Number(t.battle.enemies.toughness(t.ids[0]!).toFixed(6))
    t.use('basic', 'b')
    expect(left()).toBe(1000 - 45)
    t.use('basic', 'a')
    // The attack (45), then 250 flat; her Follow-Up then takes 5 x 13.5 and is itself a partner's attack on an enemy already used up.
    expect(left()).toBe(1000 - 45 - 45 - 250 - 67.5)
    t.use('basic', 'a')
    expect(left()).toBe(1000 - 45 - 45 - 250 - 67.5 - 45)
  })

  it('E1: the fixed amount is at least 10 and at most 300, and deals no Super Break', () => {
    const big = setup({ eidolon: 1, toughness: 100_000, techniques: true })
    big.use('basic')
    expect(big.battle.enemies.toughness(big.ids[0]!)).toBe(100_000 - 30 - 300)
    expect(big.sum('SUPER_BREAK', 'dahlia')).toBe(UNBROKEN * 1.0)
    // No Fire weakness, so only the fixed amount comes off: 25% of 36 is 9, raised to 10.
    const small = setup({ eidolon: 1, toughness: 36, weaknesses: ['Lightning'] })
    small.use('basic')
    expect(small.battle.enemies.toughness(small.ids[0]!)).toBe(26)
  })

  it('no E1 below E1', () => {
    const t = setup()
    t.use('basic')
    expect(t.battle.enemies.toughness(t.ids[0]!)).toBe(100_000 - 30)
  })

  it('E2: RES PEN on, and Wilt on every enemy at battle start for 3 turns', () => {
    const t = setup({ eidolon: 2, enemyCount: 2 })
    for (const enemy of t.ids) expect(t.get(enemy, 'theDahlia.wilt:dahlia')!.turnsLeft).toBe(3)
    t.use('poke', 'a')
    expect(t.mate('a')).toMatchObject({ e2ResPen: true, ultDefPen: true })
    const e1 = setup({ eidolon: 1 })
    e1.use('poke', 'a')
    expect(e1.mate('a')).toMatchObject({ e2ResPen: false, ultDefPen: false })
  })

  it('E4: 10 hits, and +12% DMG taken on every enemy for 2 turns before them', () => {
    const t = setup({ eidolon: 4, enemyCount: 2 })
    t.use('basic', 'a')
    // E3 does not raise the Follow-Up; E5 does.
    expect(t.sum('FUA')).toBe(10 * 300)
    expect(t.energy()).toBe(55)
    for (const enemy of t.ids) expect(t.get(enemy, 'theDahlia.e4_vulnerability:dahlia')!.turnsLeft).toBe(2)
    expect(t.own()).toMatchObject({ e4Vuln: true })
    const e3 = setup({ eidolon: 3 })
    e3.use('basic', 'a')
    expect(e3.sum('FUA')).toBe(5 * 300)
    expect(e3.on(e3.ids[0]!)).not.toContain('theDahlia.e4_vulnerability:dahlia')
  })

  it('E6: the Break Effect switch, and a Follow-Up advances both partners by 20%', () => {
    const t = setup({ eidolon: 6 })
    const advances: Array<[string, number]> = []
    t.battle.timeline.bus.on('gaugeChanged', (g) => g.cause === 'advance' && advances.push([g.unit, g.before - g.after]))
    t.use('basic', 'a')
    expect(advances).toEqual([['dahlia', 2000], ['a', 2000]])
    expect(t.own()).toMatchObject({ e6BeBuff: true })
  })
})

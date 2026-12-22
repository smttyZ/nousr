import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { AHA } from '../battle/elation'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { YaoGuang, YAO_GUANG_RES_PEN, YAO_GUANG_WOE, YAO_GUANG_ZONE } from './yaoGuang'

const profile = loadEnemyProfile('generic-moc')
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** A different price for each hit, so a part priced from the wrong one shows. Everyone's Elation is 90%, 20% of it shared by others. */
const RATE = { basic: 1000, boon: 700, elation: 500 }

function recording() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      return fakeResult({
        BASIC: [{ damage: RATE.basic, scaling: 1 }],
        ELATION_SKILL: [{ damage: RATE.elation, scaling: 1 }],
        ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: RATE.boon * h.multiple, scaling: h.multiple })) }),
      }, { ...ZERO_STATS, ELATION: 0.9, SHARED_ELATION: 0.2 })
    },
  }
  return { kernel, requests }
}

const hit = (attacker: string, shape: 'single' | 'aoe') => ({ attacker, ability: 'BASIC', parts: [{ shape, scaling: 1, hit: 0 } as const] })

const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack(hit(self.key, 'single'))) },
      skill: {
        kind: 'skill',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'skill', 'skill', () => {
          battle.spendSkillPoints(1)
          battle.attack(hit(self.key, 'aoe'))
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options {
  eidolon?: number
  spd?: number
  enemyCount?: number
  techniques?: boolean
  skillPoints?: number
  levels?: LevelView
  energy?: number
}

const member = (key: string, kit: Kit, eidolon: number, baseSpd: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

/** An action event that hit the primary enemy, as the battle would emit it. */
const lastAction = (battle: Battle): EngineEvents['actionUsed'] => ({
  actor: 'ally', action: 'lord', kind: 'followUp', serial: 99, at: 0, cycle: 1, damage: 0, skillPointsBefore: 3, skillPointsAfter: 3,
  enemiesHit: [battle.primary], hitChance: { [battle.primary]: 1 }, expectedEnemiesHit: 1, debuffed: [],
} as unknown as EngineEvents['actionUsed'])

/** Yao Guang and an ally, built but not run: actions are used by hand. */
function setup(options: Options = {}) {
  const { kernel, requests } = recording()
  const battle = new Battle({
    members: [member('yg', YaoGuang, options.eidolon ?? 0, options.spd ?? 150, options.levels), member('ally', ally, 0, 100)],
    policy: [],
    profile,
    enemyCount: options.enemyCount ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: options.energy ?? 0, skillPoints: options.skillPoints ?? 3, techniques: options.techniques ?? false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.elation.start()
  const yg = battle.member('yg')
  const use = (action: 'basic' | 'skill' | 'ultimate') => yg.instance.actions[action]!.use()
  const state = (enemy = battle.primary) => yg.instance.attackerState(enemy)
  const team = (enemy = battle.primary) => yg.instance.teammateState(battle.member('ally'), enemy)
  const sum = (ability: string) => dealt.filter((d) => d.ability === ability).reduce((n, d) => n + d.damage, 0)
  /** One turn of `unit`, at both phases. */
  let serial = 100
  const turn = (unit: string) => {
    const info = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const clearBanger = () => {
    for (const m of battle.timeline.modifiers.on('yg')) if (m.id.startsWith('elation.')) battle.timeline.modifiers.remove('yg', m.id)
  }
  const ahaTurn = (extra = false) => battle.elation.takeTurn({ unit: AHA, serial: 1, index: 1, at: 0, cycle: 1, ...(extra && { extra: true as const }) })
  return { battle, requests, dealt, yg, use, state, team, sum, turn, clearBanger, ahaTurn }
}

describe('the kit', () => {
  it('is an Elation character of the path, element and energy of the text, with Participant ID 116', () => {
    expect([YaoGuang.characterId, YaoGuang.path, YaoGuang.element, YaoGuang.maxEnergy]).toEqual(['1502', 'Elation', 'Physical', 180])
    expect(setup().yg.instance.elationSkill!.order).toBe(116)
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic: +30 energy, +1 SP, 90% on the target and 30% beside it, and its Great Boon', () => {
    const t = setup({ enemyCount: 3 })
    t.use('basic')
    expect(t.battle.party.get('yg').energy).toBe(30)
    expect(t.battle.skillPoints).toBe(4)
    // 0.9 + 2 x 0.3 of the Basic, plus one 20% Boon (the expected value of one random target).
    expect(t.sum('BASIC')).toBeCloseTo(1.5 * RATE.basic, 6)
    expect(t.sum('EXTRA')).toBeCloseTo(0.2 * RATE.boon, 6)
  })

  it('no Great Boon without Certified Banger', () => {
    const t = setup()
    t.clearBanger()
    t.use('basic')
    expect(t.sum('BASIC')).toBeCloseTo(0.9 * RATE.basic, 6)
    expect(t.sum('EXTRA')).toBe(0)
  })

  it('gains no Punchline without the Zone', () => {
    const t = setup()
    t.use('basic')
    expect(t.battle.elation.punchline).toBe(1)
  })

  it('Skill: -1 SP, +30 energy, the Zone, and 3 Punchline for itself and each Basic while it is up', () => {
    const t = setup()
    t.use('skill')
    expect([t.battle.skillPoints, t.battle.party.get('yg').energy, t.battle.elation.punchline]).toEqual([2, 30, 4])
    t.use('basic')
    expect(t.battle.elation.punchline).toBe(7)
  })

  it('the Zone counts down at the start of her turns: gone at the start of the third after the Skill', () => {
    const t = setup()
    t.use('skill')
    t.turn('yg')
    t.turn('yg')
    expect(t.battle.timeline.modifiers.has('yg', YAO_GUANG_ZONE)).toBe(true)
    const info = { unit: 'yg', serial: 500, index: 500, at: 0, cycle: 1 }
    t.battle.timeline.modifiers.tick(info, 'turnStart')
    expect(t.battle.timeline.modifiers.has('yg', YAO_GUANG_ZONE)).toBe(false)
  })

  it('needs a Skill Point', () => {
    expect(setup({ skillPoints: 0 }).yg.instance.actions.skill!.canUse()).toBe(false)
  })
})

describe('Ultimate', () => {
  it('spends 180, gives 5 energy, 5 Punchline, RES PEN to all allies and Aha a fixed turn of 20 that consumes none', () => {
    const t = setup({ energy: 1 })
    expect(t.yg.instance.actions.ultimate!.canUse()).toBe(true)
    const granted: unknown[] = []
    const original = t.battle.elation.grantFixedInstant.bind(t.battle.elation)
    t.battle.elation.grantFixedInstant = (fixed) => {
      granted.push(fixed)
      original(fixed)
    }
    t.use('ultimate')
    expect(granted).toEqual([{ punchline: 20, by: 'yg' }])
    expect(t.battle.party.get('yg').energy).toBe(5)
    expect(t.battle.elation.punchline).toBe(6)
    expect(['yg', 'ally'].map((u) => t.battle.timeline.modifiers.has(u, YAO_GUANG_RES_PEN))).toEqual([true, true])
  })

  it('at E1 the fixed count is 40', () => {
    const t = setup({ energy: 1, eidolon: 1 })
    const counts: number[] = []
    t.battle.timeline.bus.on('ahaInstantStart', (e) => counts.push(e.punchline))
    t.use('ultimate')
    t.ahaTurn(true)
    expect(counts).toEqual([40])
  })

  it('RES PEN lasts 3 turns of each ally, counted at their end', () => {
    const t = setup({ energy: 1 })
    t.use('ultimate')
    t.turn('ally')
    t.turn('ally')
    expect(t.team().characterConditionals!.ultResPenBuff).toBe(true)
    t.turn('ally')
    expect(t.team().characterConditionals!.ultResPenBuff).toBe(false)
    expect(t.state().characterConditionals!.ultResPenBuff).toBe(true)
  })

  it('RES PEN counts down at the end of a turn, not at its start', () => {
    const t = setup({ energy: 1 })
    t.use('ultimate')
    for (let i = 1; i <= 3; i++) t.battle.timeline.modifiers.tick({ unit: 'ally', serial: 900 + i, index: i, at: 0, cycle: 1 }, 'turnStart')
    expect(t.battle.timeline.modifiers.get('ally', YAO_GUANG_RES_PEN)!.turnsLeft).toBe(3)
  })

  it('marks its own extra Aha turn, and no other', () => {
    const t = setup({ energy: 1 })
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.state().characterConditionals!.yaoguangAhaInstant))
    t.use('ultimate')
    t.ahaTurn()
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((v) => v === false)).toBe(true)
    seen.length = 0
    t.ahaTurn(true)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((v) => v === true)).toBe(true)
    expect(t.team().characterConditionals!.yaoguangAhaInstant).toBe(false)
    // Someone else's fixed turn is not hers.
    t.battle.elation.grantFixedInstant({ punchline: 20, by: 'ally' })
    seen.length = 0
    t.ahaTurn(true)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((v) => v === false)).toBe(true)
  })
})

describe('Great Boon', () => {
  it("rides on a teammate's attack as that teammate's damage, once, or twice when it consumed Skill Points", () => {
    const t = setup({ enemyCount: 3 })
    const act = (action: 'basic' | 'skill') => {
      t.dealt.length = 0
      t.battle.member('ally').instance.actions[action]!.use()
      return t.dealt.filter((d) => d.ability === 'EXTRA')
    }
    const single = act('basic')
    expect(single.map((d) => [d.attacker, d.enemy])).toEqual([['ally', t.battle.primary]])
    expect(single[0]!.damage).toBeCloseTo(0.2 * RATE.boon, 6)
    const all = act('skill')
    expect(all).toHaveLength(3)
    for (const d of all) expect(d.damage).toBeCloseTo((2 * 0.2 * RATE.boon) / 3, 6)
    // The Skill Point of the action before does not count again.
    expect(act('basic')[0]!.damage).toBeCloseTo(0.2 * RATE.boon, 6)
  })

  it('is priced with her Certified Banger, and her Elation where hers is higher', () => {
    const t = setup()
    t.battle.member('ally').instance.actions.basic!.use()
    expect(t.requests.at(-1)!.extraHits).toEqual([{ id: 'yaoGuang.great_boon', damageType: 'ELATION', multiple: 1, punchline: 20, minElation: 0.9 }])
    t.clearBanger()
    t.dealt.length = 0
    t.battle.member('ally').instance.actions.basic!.use()
    expect(t.requests.at(-1)!.extraHits).toBeUndefined()
    expect(t.dealt.filter((d) => d.ability === 'EXTRA')).toEqual([])
  })

  it('does not ride on a trigger, a summon, or an action that hits nobody', () => {
    const t = setup()
    const { battle } = t
    battle.performAction('ally', 'box', 'trigger', () => battle.attack(hit('ally', 'single')))
    battle.performAction('ally', 'dance', 'skill', () => {})
    battle.timeline.bus.emit('actionUsed', { ...lastAction(battle), summon: 'ally.lord' })
    expect(t.sum('EXTRA')).toBe(0)
  })

  it("rides on a memosprite's attack as its owner's damage", () => {
    const t = setup()
    t.battle.timeline.bus.emit('actionUsed', { ...lastAction(t.battle), actor: 'ally.memo', owner: 'ally' })
    expect(t.dealt.map((d) => [d.attacker, d.ability])).toEqual([['ally', 'EXTRA']])
  })

  it('falls on the enemies a random attack may have hit in proportion to their chances', () => {
    const t = setup({ enemyCount: 3 })
    const [first, second] = t.battle.enemies.ids as [string, string]
    t.battle.performAction('ally', 'x', 'skill', () =>
      t.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [
        { shape: 'single', target: first, scaling: 1, hit: 0 },
        { shape: 'single', target: second, scaling: 1, hit: 0, random: { hits: 1, chance: 0.5 } },
      ] }))
    const boon = t.dealt.filter((d) => d.ability === 'EXTRA')
    expect(boon.map((d) => [d.enemy, Math.round((d.damage / (0.2 * RATE.boon)) * 1e6) / 1e6])).toEqual([[first, 0.666667], [second, 0.333333]])
  })
})

describe('Certified Banger', () => {
  it('lasts 3 of her turns with trace B3, and 2 without', () => {
    const table = loadLevelTable('1502', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, true, false]
    for (const [turns, t] of [[3, setup()], [2, setup({ levels: new LevelView(table, levels, 0) })]] as const) {
      for (let i = 1; i < turns; i++) t.turn('yg')
      expect(t.battle.elation.certifiedBanger('yg')).toBe(20)
      t.turn('yg')
      expect(t.battle.elation.certifiedBanger('yg')).toBe(0)
    }
  })
})

describe('Elation Skill', () => {
  it('+5 energy, +1 SP, Woe on every enemy, 100% on each and 5 bounces of 20%, then a Boon', () => {
    const t = setup({ enemyCount: 3 })
    t.battle.elation.useElationSkill('yg', 20)
    expect(t.battle.party.get('yg').energy).toBe(5)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.enemies.ids.map((id) => t.battle.timeline.modifiers.has(id, YAO_GUANG_WOE))).toEqual([true, true, true])
    expect(t.sum('ELATION_SKILL')).toBeCloseTo((3 * 1 + 5 * 0.2) * RATE.elation, 6)
    expect(t.sum('EXTRA')).toBeCloseTo(0.2 * RATE.boon, 6)
  })

  it('has Woe in place before its own damage, and reports the count taken into account', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability !== 'ELATION_SKILL') return
      seen.push([t.state().characterConditionals!.woesWhisperVulnerability, t.state().characterConditionals!.punchlineStacks])
    })
    t.battle.elation.useElationSkill('yg', 33)
    expect(seen[0]).toEqual([true, 33])
  })

  it('Woe lasts 3 turns of the enemy, counted at their end', () => {
    const t = setup()
    t.battle.elation.useElationSkill('yg', 20)
    const enemy = t.battle.primary
    t.turn(enemy)
    t.turn(enemy)
    expect(t.battle.timeline.modifiers.has(enemy, YAO_GUANG_WOE)).toBe(true)
    t.turn(enemy)
    expect(t.battle.timeline.modifiers.has(enemy, YAO_GUANG_WOE)).toBe(false)
  })

  it('at E5 is 110% and 22%, and E6 doubles it; the Boon is 22%', () => {
    for (const [eidolon, times] of [[5, 1], [6, 2]] as const) {
      const t = setup({ eidolon })
      t.battle.elation.useElationSkill('yg', 20)
      expect(t.sum('ELATION_SKILL')).toBeCloseTo(times * (1.1 + 5 * 0.22) * RATE.elation, 6)
      expect(t.sum('EXTRA')).toBeCloseTo(0.22 * RATE.boon, 6)
    }
  })

  it('at E3 the Basic, Skill share and Elation Skill rise', () => {
    const t = setup({ eidolon: 3 })
    t.clearBanger()
    t.use('basic')
    expect(t.sum('BASIC')).toBeCloseTo(0.99 * RATE.basic, 6)
    t.battle.elation.useElationSkill('yg', 20)
    expect(t.sum('ELATION_SKILL')).toBeCloseTo((1.05 + 5 * 0.21) * RATE.elation, 6)
  })

  it("the Aha ascension raises the Boon by 20% of itself per level", () => {
    const t = setup()
    t.battle.elation.setAscension('aeon', { level: 2, refund: 0.1 })
    t.use('basic')
    expect(t.sum('EXTRA')).toBeCloseTo(0.2 * 1.4 * RATE.boon, 6)
  })
})

describe('what she tells the kernel', () => {
  it('as attacker: the Banger she holds, the Zone, her trace B1; no count outside an Elation Skill', () => {
    const t = setup()
    expect(t.state().characterConditionals).toMatchObject({
      certifiedBangerStacks: 20, certifiedBanger: false, punchlineStacks: 0, skillZoneActive: false, traceSpdElation: true,
    })
  })

  it('shares her own live Elation, without what others shared to her', () => {
    const t = setup()
    t.use('basic')
    expect(t.team().characterConditionals).toMatchObject({ certifiedBanger: false, teammateCertifiedBangerStacks: 20, skillZoneActive: false })
    expect(t.team().characterConditionals!.teammateElationValue).toBeCloseTo(0.7, 9)
  })

  it('at E2 the Zone raises every ally SPD by 12%, until it ends', () => {
    const t = setup({ eidolon: 2, spd: 150 })
    t.use('skill')
    expect(t.battle.timeline.spd('ally')).toBeCloseTo(112, 9)
    expect(t.battle.timeline.spd('yg')).toBeCloseTo(168, 9)
    for (let i = 0; i < 3; i++) t.turn('yg')
    expect([t.battle.timeline.spd('ally'), t.battle.timeline.spd('yg')]).toEqual([100, 150])
  })

  it('below E2 the Zone gives no SPD', () => {
    const t = setup({ eidolon: 1 })
    t.use('skill')
    expect(t.battle.timeline.spd('ally')).toBe(100)
  })

  it('going down takes the Zone with her', () => {
    const t = setup({ eidolon: 2 })
    t.use('skill')
    t.battle.party.takeDamage('yg', 1e12, t.battle.primary)
    expect(t.battle.timeline.spd('ally')).toBe(100)
  })
})

describe('below maximum levels and locked traces', () => {
  const table = loadLevelTable('1502', 0)!
  const view = (change: (l: ReturnType<typeof maxLevels>) => void) => {
    const levels = maxLevels(table, 0)
    change(levels)
    return new LevelView(table, levels, 0)
  }

  it('scales multiples by the table', () => {
    const t = setup({ levels: view((l) => Object.assign(l.abilities, { basic: 1, talent: 1, elation: 1 })) })
    t.use('basic')
    expect(t.sum('BASIC')).toBeCloseTo(0.45 * RATE.basic, 6)
    expect(t.sum('EXTRA')).toBeCloseTo(0.1 * RATE.boon, 6)
    t.battle.elation.useElationSkill('yg', 20)
    expect(t.sum('ELATION_SKILL')).toBeCloseTo((0.5 + 5 * 0.1) * RATE.elation, 6)
  })

  it('injects the difference for the Zone share and the RES PEN', () => {
    const t = setup({ energy: 1, levels: view((l) => Object.assign(l.abilities, { skill: 1, ult: 1 })) })
    t.use('basic')
    t.use('skill')
    t.battle.party.setEnergy('yg', 180)
    t.use('ultimate')
    const buffs = t.team().injectedBuffs!
    expect(buffs.find((b) => b.stat === 'RES_PEN')!.value).toBeCloseTo(-0.1, 9)
    expect(buffs.find((b) => b.stat === 'ELATION')!.value).toBeCloseTo(-0.1 * 0.7, 9)
    expect(t.state().injectedBuffs!.find((b) => b.stat === 'ELATION')!.target).toBe('self')
  })

  it("a teammate's RES PEN correction follows that teammate's own buff", () => {
    const t = setup({ energy: 1, levels: view((l) => Object.assign(l.abilities, { ult: 1 })) })
    t.use('ultimate')
    t.battle.timeline.modifiers.remove('ally', YAO_GUANG_RES_PEN)
    expect(t.team().injectedBuffs).toEqual([])
  })

  it('a locked B1 gives no SPD Elation, a locked B2 no Skill Point and no CRIT DMG', () => {
    const t = setup({ levels: view((l) => { l.majorTraces = [false, false, true] }) })
    expect(t.state().characterConditionals!.traceSpdElation).toBe(false)
    expect(t.state().injectedBuffs).toEqual([expect.objectContaining({ stat: 'CRIT_DMG', value: -0.6 })])
    t.battle.elation.useElationSkill('yg', 20)
    expect(t.battle.skillPoints).toBe(3)
  })
})

describe('Technique', () => {
  it('deploys the Zone at the start of battle without a Skill Point, with the energy and Punchline of the cast', () => {
    const t = setup({ techniques: true })
    t.yg.instance.onBattleStart!({ techniques: true })
    expect([t.battle.skillPoints, t.battle.party.get('yg').energy, t.battle.elation.punchline]).toEqual([3, 30, 4])
    expect(t.battle.timeline.modifiers.has('yg', YAO_GUANG_ZONE)).toBe(true)
  })

  it('does nothing without techniques', () => {
    const t = setup()
    t.yg.instance.onBattleStart!({ techniques: false })
    expect(t.battle.timeline.modifiers.has('yg', YAO_GUANG_ZONE)).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { Battle, type MemberSetup } from '../battle/battle'
import type { ElationSkillUse } from '../battle/elation'
import { AHA } from '../battle/elation'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { LevelView } from '../levels/levels'
import type { Kit } from './kit'
import { E2_MODIFIER, E4_MODIFIER, Sparxie, sparxieScalings } from './sparxie'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Damage per 100%: Basic ATK hit 1000, its Elation hit 2000, the Ultimate 700 and its Elation hit 3000, the Elation Skill 500. Her Elation is 50%, 86% with E4's. */
const kernel: DamageKernel = {
  actionDamage: (request) =>
    fakeResult({
      BASIC: [{ damage: 1000, scaling: 1 }, { damage: 2000, scaling: 1 }],
      ULT: [{ damage: 700, scaling: 1 }, { damage: 3000, scaling: 1 }],
      ELATION_SKILL: [{ damage: 500, scaling: 1 }],
    }, { ...ZERO_STATS, ELATION: request.attacker.characterConditionals?.e4UltElation === true ? 0.86 : 0.5 }),
}

const bystander = (path: 'Elation' | 'Harmony'): Kit => ({
  characterId: 'other',
  path,
  element: 'Ice',
  maxEnergy: 0,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
})

interface Options {
  eidolon?: number
  enemies?: number
  skillPoints?: number
  elation?: number
  levels?: LevelView
  techniques?: boolean
  start?: boolean
}

function setup(o: Options = {}) {
  const member = (key: string, kit: Kit, eidolon: number): MemberSetup => ({
    key,
    kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1501', lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
    ...(key === 'sparxie' && o.levels !== undefined && { levels: o.levels }),
  })
  const others = Array.from({ length: (o.elation ?? 1) - 1 }, (_, i) => member(`e${i}`, bystander('Elation'), 0))
  const battle = new Battle({
    members: [member('sparxie', Sparxie, o.eidolon ?? 0), member('friend', bystander('Harmony'), 0), ...others],
    policy: [],
    profile,
    enemyCount: o.enemies ?? 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: o.skillPoints ?? 5, techniques: o.techniques ?? false },
    kernel,
  })
  const me = battle.member('sparxie')
  const hits: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (h) => hits.push(h))
  const spends: EngineEvents['skillPointsChanged'][] = []
  battle.timeline.bus.on('skillPointsChanged', (c) => c.amount < 0 && spends.push(c))
  const toughness: Record<string, number> = {}
  const reduce = battle.enemies.reduceToughness.bind(battle.enemies)
  battle.enemies.reduceToughness = (enemy, amount) => {
    toughness[enemy] = (toughness[enemy] ?? 0) + amount
    return reduce(enemy, amount)
  }
  if (o.start !== false) {
    battle.elation.start()
    me.instance.onBattleStart?.({ techniques: o.techniques ?? false })
  }
  const use = (name: string) => me.instance.actions[name]!.use()
  const q = (name: string) => me.instance.quantities![name]!() as number
  const conditionals = () => me.instance.attackerState(battle.primary).characterConditionals!
  const teamView = () => me.instance.teammateState(battle.member('friend'), battle.primary).characterConditionals!
  const total = (ability?: string) => hits.filter((h) => ability === undefined || h.ability === ability).reduce((a, h) => a + h.damage, 0)
  const onEnemy = (i: number) => hits.filter((h) => h.enemy === battle.enemies.ids[i]).reduce((a, h) => a + h.damage, 0)
  const energy = () => battle.party.get('sparxie').energy
  const skillPointsNow = () => battle.skillPoints
  const instant = (skill?: Partial<ElationSkillUse>) =>
    me.instance.elationSkill!.use({ punchline: 10, instant: true, dealt: () => 0, ...skill })
  const primaryIndex = () => battle.enemies.ids.indexOf(battle.primary)
  return { battle, me, use, q, conditionals, teamView, total, onEnemy, energy, skillPointsNow, hits, spends, toughness, instant, primaryIndex }
}

/** Strips Certified Banger. */
const noBanger = (battle: Battle) => {
  for (const m of [...battle.timeline.modifiers.on('sparxie')]) if (m.id.startsWith('elation.')) battle.timeline.modifiers.remove('sparxie', m.id)
}

describe('multiples by eidolon', () => {
  it('E3 raises Basic, Engagement Farming and the Elation Skill; E5 the Ultimate, Talent and Elation Skill', () => {
    expect(sparxieScalings(0)).toMatchObject({ basic: 1, bloom: 1, bloomAdjacent: 0.5, farm: 0.2, farmAdjacent: 0.1, talentMain: 0.4, ultAtk: 0.5, ultElation: 0.48, elationAoe: 0.5, elationBounce: 0.25 })
    expect(sparxieScalings(3)).toMatchObject({ basic: 1.1, bloom: 1.1, bloomAdjacent: 0.55, farm: 0.22, farmAdjacent: 0.11, talentMain: 0.4, elationAoe: 0.525, elationBounce: 0.2625 })
    expect(sparxieScalings(5)).toMatchObject({ talentMain: 0.44, talentAdjacent: 0.22, talentBounce: 0.22, ultAtk: 0.54, ultElation: 0.528, elationAoe: 0.55, elationBounce: 0.275 })
  })
})

describe('Basic ATK', () => {
  it('hits one enemy for 100%, +1 point, +20 energy, 30 toughness, and no Talent', () => {
    const t = setup({ skillPoints: 2 })
    t.use('basic')
    expect(t.total()).toBeCloseTo(1000, 6)
    expect(t.skillPointsNow()).toBe(3)
    expect(t.energy()).toBeCloseTo(20, 9)
    expect(t.toughness[t.battle.primary]).toBeCloseTo(30, 9)
    expect(t.conditionals().enhancedBasic).toBe(false)
  })
})

describe('the livestream', () => {
  it('farms until under 1 point (7 times from 5), gains 0.4 points and 1.2 Punchline each, then Bloom! gives 1 point and 40 energy', () => {
    const t = setup()
    t.use('skill')
    // 5 - 7 x 0.6 = 0.8, +1 from Bloom!. Punchline: 1 at the start + 7 x 1.2.
    expect(t.spends).toHaveLength(7)
    expect(t.skillPointsNow()).toBeCloseTo(1.8, 9)
    expect(t.battle.elation.punchline).toBeCloseTo(9.4, 9)
    expect(t.energy()).toBeCloseTo(40, 9)
  })

  it('Bloom! and the Talent: main (1 + 7 x 0.2) ATK, adjacent half; Talent 40% / 20% and 7 bounces of 20% among the 3 hit', () => {
    const t = setup()
    t.use('skill')
    const bounce = (7 * 0.2) / 3
    const p = t.primaryIndex()
    expect(t.onEnemy(p)).toBeCloseTo(2400 + 2000 * (0.4 + bounce), 6)
    expect(t.onEnemy(p === 0 ? 1 : p - 1)).toBeCloseTo(1200 + 2000 * (0.2 + bounce), 6)
    expect(t.total()).toBeCloseTo(9200, 6)
  })

  it('a bounce only reaches the primary and its neighbours', () => {
    const t = setup({ enemies: 5 })
    t.use('skill')
    const p = t.primaryIndex()
    for (let i = 0; i < 5; i++) if (Math.abs(i - p) > 1) expect(t.onEnemy(i)).toBe(0)
  })

  it('toughness: 30 main, 15 adjacent, 15 per farm bounce shared among those hit', () => {
    const t = setup()
    t.use('skill')
    const p = t.primaryIndex()
    expect(t.toughness[t.battle.primary]).toBeCloseTo(30 + (15 * 7) / 3, 9)
    expect(t.toughness[t.battle.enemies.ids[p === 0 ? 1 : p - 1]!]).toBeCloseTo(15 + (15 * 7) / 3, 9)
  })

  it('without Certified Banger there is no Talent damage', () => {
    const t = setup()
    noBanger(t.battle)
    t.use('skill')
    expect(t.total()).toBeCloseTo(1000 * (2.4 + 2 * 1.2), 6)
    expect(t.conditionals().certifiedBanger).toBe(false)
  })

  it('stops at 20 farms', () => {
    const t = setup()
    t.battle.raiseMaxSkillPoints('test', 20)
    t.battle.gainSkillPoints(20)
    t.use('skill')
    expect(t.spends).toHaveLength(20)
  })

  it('needs 1 point or a Thrill', () => {
    const t = setup({ skillPoints: 0 })
    expect(t.me.instance.actions.skill!.canUse()).toBe(false)
    t.instant()
    expect(t.me.instance.actions.skill!.canUse()).toBe(true)
  })

  it('logs one Basic ATK action, never a Skill', () => {
    const t = setup()
    const kinds: string[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => kinds.push(a.kind))
    t.use('skill')
    expect(kinds).toEqual(['basic'])
  })

  it('sends the farm count while pricing, and only then', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push([t.conditionals().enhancedBasic, t.conditionals().engagementFarmingStacks]))
    t.use('skill')
    expect(seen[0]).toEqual([true, 7])
    expect(t.conditionals().engagementFarmingStacks).toBe(0)
    expect(t.conditionals().enhancedBasic).toBe(false)
  })
})

describe('Thrill', () => {
  it('is spent first, leaves the team points alone, and is announced as consumption', () => {
    const t = setup({ skillPoints: 1 })
    t.instant()
    expect(t.q('thrill')).toBe(2)
    t.use('skill')
    // Two farms on Thrill (no point moves; +0.4 each), then on the team's 1.8: 1.8 -> 1.2 -> 0.6.
    expect(t.q('thrill')).toBe(0)
    expect(t.spends.map((c) => c.amount)).toEqual([-1, -1, -1, -1])
    expect(t.spends[0]).toMatchObject({ by: 'sparxie', before: 1, after: 1 })
    expect(t.skillPointsNow()).toBeCloseTo(0.6 + 1, 9)
  })
})

describe('the Ultimate', () => {
  const full = (o: Options = {}) => {
    const t = setup(o)
    t.battle.party.setEnergy('sparxie', 160)
    return t
  }

  it.each([[1, 1 + 2 + 2, 1], [2, 2 + 2 + 4, 1], [3, 3 + 2 + 8, 4], [4, 4 + 2 + 8, 4]])(
    'with %i Elation characters: Punchline and Thrill',
    (elation, punchline, thrill) => {
      const t = full({ elation })
      t.use('ultimate')
      expect(t.battle.elation.punchline).toBeCloseTo(punchline, 9)
      expect(t.q('thrill')).toBe(thrill)
    },
  )

  it('spends the energy, gives 5 back, deals its ATK hit and the Talent Elation on all and removes 60 toughness', () => {
    const t = full()
    t.use('ultimate')
    expect(t.energy()).toBeCloseTo(5, 9)
    // (0.6 x 50% Elation + 50%) of ATK.
    expect(t.total()).toBeCloseTo(3 * ((0.6 * 0.5 + 0.5) * 700 + 0.48 * 3000), 6)
    expect(Object.values(t.toughness)).toEqual([60, 60, 60])
  })

  it('without Certified Banger deals only its ATK hit', () => {
    const t = full()
    noBanger(t.battle)
    t.use('ultimate')
    expect(t.total()).toBeCloseTo(3 * 0.8 * 700, 6)
    expect(Object.values(t.toughness)).toEqual([60, 60, 60])
  })

  it('E4: its own Elation already counts in the ATK multiple; E5 raises the 50% to 54%', () => {
    const t = full({ eidolon: 5 })
    noBanger(t.battle)
    t.use('ultimate')
    expect(t.total()).toBeCloseTo(3 * (0.6 * 0.86 + 0.54) * 700, 6)
  })

  it('without the trace B2 gives only 2 Punchline and no Thrill', () => {
    const t = full({ levels: { ratio: () => 1, major: (n: number) => n !== 2 } as unknown as LevelView })
    t.use('ultimate')
    expect(t.battle.elation.punchline).toBe(3)
    expect(t.q('thrill')).toBe(0)
  })

  it('E4: 5 more Punchline and Elation for 3 of her turns, counted at their end', () => {
    const t = full({ eidolon: 4 })
    t.use('ultimate')
    // 1 at the start + 2 + 2 + 5.
    expect(t.battle.elation.punchline).toBe(10)
    const m = t.battle.timeline.modifiers.get('sparxie', E4_MODIFIER)!
    expect(m.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
    expect(t.conditionals().e4UltElation).toBe(true)
    for (let i = 1; i <= 3; i++) {
      t.battle.timeline.modifiers.tick({ unit: 'sparxie', serial: i, index: i, at: 0, cycle: 1 }, 'turnStart')
      expect(t.q('e4_buff')).toBe(true)
      t.battle.timeline.modifiers.tick({ unit: 'sparxie', serial: i, index: i, at: 0, cycle: 1 }, 'turnEnd')
    }
    expect(t.q('e4_buff')).toBe(false)
  })

  it('no E4 buff below E4', () => {
    const t = full({ eidolon: 3 })
    t.use('ultimate')
    expect(t.q('e4_buff')).toBe(false)
  })
})

describe('the Elation Skill', () => {
  it('has Participant ID 144', () => {
    expect(setup().me.instance.elationSkill!.order).toBe(144)
  })

  it('50% on all and 20 x 25%, 2 Thrill, 5 energy, 20 and 5 toughness', () => {
    const t = setup()
    t.instant()
    expect(t.total()).toBeCloseTo(500 * (3 * 0.5 + 20 * 0.25), 6)
    expect(t.q('thrill')).toBe(2)
    expect(t.energy()).toBeCloseTo(5, 9)
    expect(t.toughness[t.battle.primary]).toBeCloseTo(20 + (5 * 20) / 3, 9)
  })

  it('E6: one more bounce per whole Punchline taken into account, up to 40', () => {
    const at = (punchline: number) => {
      const t = setup({ eidolon: 6 })
      t.instant({ punchline })
      return t.total() / 500
    }
    expect(at(7.9)).toBeCloseTo(3 * 0.55 + 27 * 0.275, 9)
    expect(at(80)).toBeCloseTo(3 * 0.55 + 40 * 0.275, 9)
  })

  it('ascension raises the multiple by 1.5, or 2.2 at level 2', () => {
    for (const [level, factor] of [[1, 1.5], [2, 2.2]] as const) {
      const t = setup()
      t.battle.elation.setAscension('aha', { level, refund: 0 })
      t.instant()
      expect(t.total()).toBeCloseTo(500 * 6.5 * factor, 6)
    }
  })

  it('ascension: a Straight Fire gives 1 more Punchline per 10 held, at most 8', () => {
    for (const [held, extra] of [[9, 0], [30, 3], [200, 8]] as const) {
      const t = setup({ skillPoints: 1 })
      t.battle.elation.setAscension('aha', { level: 1, refund: 0 })
      t.battle.elation.gainPunchline(held - 1)
      t.use('skill')
      expect(t.battle.elation.punchline).toBeCloseTo(held + 0.2 * (2 + extra) + 0.8, 9)
    }
  })

  it('pricing: the accounted Punchline in her own skill, the held one otherwise', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.conditionals().punchlineStacks))
    t.battle.elation.useElationSkill('sparxie', 40)
    expect(seen[0]).toBe(40)
    expect(t.conditionals().punchlineStacks).toBe(1)
    expect(t.conditionals().certifiedBangerStacks).toBe(20)
  })

  it('a fixed count differing from the Punchline held is corrected for the CRIT DMG trace and E1', () => {
    const t = setup({ eidolon: 1 })
    let injected: unknown
    t.battle.timeline.bus.on('damageDealt', () => (injected = t.me.instance.attackerState(t.battle.primary).injectedBuffs))
    t.battle.elation.useElationSkill('sparxie', 20)
    // Held 1: +8% CD and +1.5% PEN. At 20 Fribbels applies 80% and 15%.
    const buffs = injected as Array<{ stat: string, value: number }>
    expect(buffs.find((b) => b.stat === 'CRIT_DMG')!.value).toBeCloseTo(0.08 - 0.8, 9)
    expect(buffs.find((b) => b.stat === 'RES_PEN')!.value).toBeCloseTo(0.015 - 0.15, 9)
    expect(t.me.instance.attackerState(t.battle.primary).injectedBuffs).toEqual([])
  })
})

describe('after Aha', () => {
  const turn = (t: ReturnType<typeof setup>) => t.battle.elation.takeTurn({ unit: AHA, serial: 1, index: 1, at: 0, cycle: 1 })

  it('E1 gains 5 Punchline after the Instant', () => {
    const t = setup({ eidolon: 1 })
    turn(t)
    expect(t.battle.elation.punchline).toBe(1 + 5)
    const u = setup({ eidolon: 0 })
    turn(u)
    expect(u.battle.elation.punchline).toBe(1)
  })

  it('E2 gives 2 more Thrill and an extra turn', () => {
    const t = setup({ eidolon: 2 })
    turn(t)
    expect(t.q('thrill')).toBe(2 + 2)
    expect(t.battle.timeline.pendingExtraTurns()).toContain('sparxie')
    const u = setup({ eidolon: 1 })
    turn(u)
    expect(u.q('thrill')).toBe(2)
    expect(u.battle.timeline.pendingExtraTurns()).not.toContain('sparxie')
  })

  it('a downed Sparxie gets neither', () => {
    const t = setup({ eidolon: 2 })
    Object.assign(t.battle.party.get('sparxie'), { downed: true })
    turn(t)
    expect(t.battle.timeline.pendingExtraTurns()).not.toContain('sparxie')
  })
})

describe('E2 CRIT DMG', () => {
  const withThrill = (eidolon: number, instants: number) => {
    const t = setup({ eidolon, skillPoints: 0 })
    for (let i = 0; i < instants; i++) t.instant()
    t.use('skill')
    return t
  }

  it('one stack per Thrill consumed, up to 4, for 2 of her turns not counting the current one', () => {
    expect(withThrill(2, 1).q('e2_stacks')).toBe(2)
    const t = withThrill(2, 3)
    expect(t.q('e2_stacks')).toBe(4)
    expect(t.conditionals().e2ThrillStacks).toBe(4)
    expect(t.battle.timeline.modifiers.get('sparxie', E2_MODIFIER)!.duration).toMatchObject({ turns: 2, tick: 'turnEnd', countApplicationTurn: false })
  })

  it('none below E2', () => {
    expect(withThrill(1, 1).q('e2_stacks')).toBe(0)
  })
})

describe('what teammates get', () => {
  it('the live Punchline, the trace and E1', () => {
    const t = setup({ eidolon: 1 })
    t.battle.elation.gainPunchline(3)
    expect(t.teamView()).toEqual({ punchlineStacks: 4, punchlineCritDmg: true, e1PunchlineResPen: true })
    expect(setup({ eidolon: 0 }).teamView().e1PunchlineResPen).toBe(false)
  })

  it('nothing while she is downed', () => {
    const t = setup({ eidolon: 1 })
    Object.assign(t.battle.party.get('sparxie'), { downed: true })
    expect(t.teamView()).toMatchObject({ punchlineCritDmg: false, e1PunchlineResPen: false })
  })

  it('locked traces are off', () => {
    const t = setup({ levels: { ratio: () => 1, major: () => false } as unknown as LevelView })
    expect(t.teamView().punchlineCritDmg).toBe(false)
    expect(t.conditionals()).toMatchObject({ punchlineCritDmg: false, atkToElation: false })
  })
})

describe('levels and technique', () => {
  it('scales every modelled multiple by the level ratio', () => {
    const t = setup({ levels: { ratio: () => 0.5, major: () => true } as unknown as LevelView })
    t.use('skill')
    expect(t.total()).toBeCloseTo(4600, 6)
    const u = setup({ levels: { ratio: () => 0.5, major: () => true } as unknown as LevelView })
    u.instant()
    expect(u.total()).toBeCloseTo(500 * 6.5 * 0.5, 6)
  })

  it('the technique gives 2 Skill Points', () => {
    expect(setup({ skillPoints: 1, techniques: true }).skillPointsNow()).toBe(3)
    expect(setup({ skillPoints: 1 }).skillPointsNow()).toBe(1)
  })
})

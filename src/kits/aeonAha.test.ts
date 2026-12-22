import { describe, expect, it } from 'vitest'
import type { Battle } from '../battle/battle'
import { AHA } from '../battle/elation'
import type { ElationSkillUse } from '../battle/elation'
import { battleOf, memberOf } from '../equipment/setTestKit'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { LevelView as View, LevelTable, MemberLevels } from '../levels/levels'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { AEON_AHA_CRIT_DMG, AEON_AHA_EMANATOR, AEON_AHA_FACES, AEON_AHA_TRUE, AeonAha, aeonAhaScalings } from './aeonAha'
import type { Kit } from './kit'

/** The fake kernel: every hit is 1000 per 100%, and an extra hit is priced by its own multiple. */
function fake(): { kernel: DamageKernel, requests: DamageRequest[] } {
  const requests: DamageRequest[] = []
  const hit = [{ damage: 1000, scaling: 1 }]
  return {
    requests,
    kernel: {
      actionDamage(request) {
        requests.push(request)
        const extra = (request.extraHits ?? []).map((h) => ({ damage: 1000 * h.multiple, scaling: h.multiple }))
        return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, ELATION_SKILL: hit, BREAK: [{ damage: 0, scaling: 0 }], ...(extra.length > 0 && { EXTRA: extra }) })
      },
    },
  }
}

/** A teammate of the Elation path (`e…`) with an Elation Skill that hits for 100%, or of another path (`h…`). */
const mate = (key: string, path: 'Elation' | 'Harmony', log: string[] = []): Kit => ({
  characterId: key,
  path,
  element: 'Fire',
  maxEnergy: 0,
  create: (battle) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(key, 'basic', 'basic', () => {
          battle.attack({ attacker: key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
      },
    },
    ...(path === 'Elation' && {
      elationSkill: {
        order: 5,
        use: (use: ElationSkillUse) => battle.performAction(key, 'elation_skill', 'elationSkill', () => {
          log.push(`${key}:${use.punchline}`)
          battle.attack({ attacker: key, ability: 'ELATION_SKILL', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
        }),
      },
    }),
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

interface Options { eidolon?: number, enemies?: number, levels?: View, start?: boolean, baseSpd?: number }

/** Aha (`me`: the key `aha` is taken by the Aha unit), an Elation teammate (`e`) and a Harmony one (`h`). */
function setup(options: Options = {}) {
  const { kernel, requests } = fake()
  const aha = { ...memberOf('me', AeonAha, undefined, { baseSpd: options.baseSpd ?? 106 }), eidolon: options.eidolon ?? 0, ...(options.levels && { levels: options.levels }) }
  const log: string[] = []
  const battle = battleOf(
    [aha, memberOf('e', mate('e', 'Elation', log), undefined, { baseSpd: 100 }), memberOf('h', mate('h', 'Harmony'), undefined, { baseSpd: 100 })],
    [{ unit: 'me', use: 'basic', when: [] }, { unit: 'e', use: 'basic', when: [] }, { unit: 'h', use: 'basic', when: [] }],
    kernel,
    { ...(options.enemies !== undefined && { enemyCount: options.enemies }), start: { energy: 0, skillPoints: 3, techniques: false } },
  )
  if (options.start !== false) battle.elation.start()
  const me = battle.member('me').instance
  const q = (name: string) => me.quantities![name]!() as number
  const wish = () => q('wishpower')
  const act = (use: 'basic' | 'skill' | 'ultimate', target?: string) => me.actions[use]!.use(target)
  const turn = (unit: string, at: 'turnStart' | 'turnEnd' = 'turnStart', serial = ++serials, extra = false) => {
    const info = { unit, serial, index: serial, at: 0, cycle: 1, ...(extra && { extra: true as const }) }
    if (at === 'turnStart') battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.bus.emit(at, info)
    if (at === 'turnEnd') battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  let serials = 0
  /** Fills Wishpower with Basic ATKs up to `n`. */
  const fill = (n = 8) => { while (wish() < n) act('basic') }
  const actions: Array<{ actor: string, action: string, kind: string }> = []
  battle.timeline.bus.on('actionStarted', (a) => actions.push(a))
  const hits: Array<{ attacker: string, ability: string, damage: number, kind?: string, enemy: string }> = []
  battle.timeline.bus.on('damageDealt', (d) => hits.push(d))
  const conditionals = (who = 'me') => me.attackerState('enemy1').characterConditionals!
  return { battle, me, wish, act, turn, fill, actions, hits, requests, log, conditionals, q }
}

const asTeammate = (t: ReturnType<typeof setup>, key: string) => t.me.teammateState(t.battle.member(key), 'enemy1')
const total = (hits: Array<{ damage: number }>) => hits.reduce((n, h) => n + h.damage, 0)

describe('Wishpower', () => {
  it('comes 1 per Basic ATK, Skill and Elation Skill, caps at 10, and the Ultimate spends 8', () => {
    const t = setup()
    t.act('basic')
    expect(t.wish()).toBe(1)
    t.act('skill', 'e')
    expect(t.wish()).toBe(2)
    t.battle.elation.useElationSkill('me', 10)
    expect(t.wish()).toBe(3)
    for (let i = 0; i < 12; i++) t.act('basic')
    expect(t.wish()).toBe(10)
    t.act('ultimate')
    expect(t.wish()).toBe(2)
  })

  it('allows the Ultimate at 8 and not at 7', () => {
    const t = setup()
    t.fill(7)
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    t.act('basic')
    expect(t.me.actions.ultimate!.canUse()).toBe(true)
  })

  it('comes 1 at the start of each turn of the Emanator, and of nobody else, and not at its end', () => {
    const t = setup()
    t.turn('e')
    expect(t.wish()).toBe(0)
    t.act('skill', 'e')
    t.turn('e')
    t.turn('e', 'turnEnd')
    t.turn('h')
    expect(t.wish()).toBe(2)
    t.act('skill', 'h')
    t.turn('e')
    expect(t.wish()).toBe(3)
    t.turn('h')
    expect(t.wish()).toBe(4)
  })

  it('trace B2: 1 for a heal or a Shield from a teammate, once until the next Ultimate', () => {
    const t = setup()
    const { party } = t.battle
    party.heal('me', 10, 'me')
    party.setShield('me', 'own', 5)
    party.heal('e', 10, 'h')
    expect(t.wish()).toBe(0)
    party.heal('me', 10, 'h')
    party.setShield('me', 'theirs', 50, 'e')
    expect(t.wish()).toBe(1)
    t.fill()
    t.act('ultimate')
    party.setShield('me', 'theirs', 500, 'e')
    expect(t.wish()).toBe(1)
  })

  it('trace B2 locked gives none', () => {
    const table = loadLevelTable('1511', 0) as LevelTable
    const levels: MemberLevels = { ...maxLevels(table, 0), majorTraces: [true, false, true] }
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.battle.party.heal('me', 10, 'h')
    expect(t.wish()).toBe(0)
  })

  it('E1: 5 at the start of battle; none before it', () => {
    const t = setup({ eidolon: 1 })
    expect(t.wish()).toBe(0)
    t.me.onBattleStart!({ techniques: false })
    expect(t.wish()).toBe(5)
    const plain = setup()
    plain.me.onBattleStart!({ techniques: false })
    expect(plain.wish()).toBe(0)
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic ATK: 50% (55% at E3), +1 Skill Point', () => {
    const t = setup()
    t.act('basic')
    expect([t.battle.skillPoints, total(t.hits)]).toEqual([4, 500])
    const e3 = setup({ eidolon: 3 })
    e3.act('basic')
    expect(total(e3.hits)).toBeCloseTo(550, 9)
  })

  it('Skill: -1 SP, the Emanator state, then a Follow-Up ATK with the Emanator`s 20% hit and 1 SP back', () => {
    const t = setup({ enemies: 2 })
    t.act('skill', 'h')
    expect(t.actions.map((a) => [a.action, a.kind])).toEqual([['skill', 'skill'], ['skill_follow_up', 'followUp']])
    expect(t.battle.skillPoints).toBe(3)
    expect(t.hits.filter((h) => h.attacker === 'me').map((h) => [h.ability, h.damage])).toEqual([['SKILL', 500], ['SKILL', 500]])
    // The extra hit is the Emanator's, on every enemy.
    expect(t.hits.filter((h) => h.attacker === 'h').map((h) => [h.ability, h.damage, h.enemy])).toEqual([['EXTRA', 200, 'enemy1'], ['EXTRA', 200, 'enemy2']])
    const extra = t.requests.find((r) => r.extraHits !== undefined)!
    expect(extra.attacker.characterId).toBe('h')
    expect(extra.extraHits).toEqual([{ id: 'aeonAha.emanator_elation', damageType: 'ELATION', multiple: 0.2, punchline: 0 }])
    // Only during the Follow-Up ATK.
    expect(asTeammate(t, 'h').extraHits).toBeUndefined()
  })

  it('the Emanator`s hit counts their own Certified Banger', () => {
    const t = setup()
    t.act('skill', 'e')
    expect(t.requests.find((r) => r.extraHits !== undefined)!.extraHits![0]).toMatchObject({ punchline: 20 })
  })

  it('55% at E5; with trace B1 locked no extra hit and no SP back', () => {
    const e5 = setup({ eidolon: 5 })
    e5.act('skill', 'h')
    expect(total(e5.hits.filter((h) => h.attacker === 'me'))).toBeCloseTo(550, 9)
    const table = loadLevelTable('1511', 0) as LevelTable
    const t = setup({ levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [false, true, true] }, 0) })
    t.act('skill', 'h')
    expect([t.battle.skillPoints, t.hits.map((h) => h.attacker)]).toEqual([2, ['me']])
  })

  it('moves the state to the next target, keeps it for the battle, and refuses a bad target', () => {
    const t = setup()
    const has = (u: string) => t.battle.timeline.modifiers.has(u, AEON_AHA_EMANATOR)
    t.act('skill', 'e')
    for (let i = 1; i <= 10; i++) t.turn('e', 'turnEnd')
    expect([has('e'), has('h')]).toEqual([true, false])
    expect([asTeammate(t, 'e').characterConditionals!.emanatorElationBuff, asTeammate(t, 'h').characterConditionals!.emanatorElationBuff]).toEqual([true, false])
    t.act('skill', 'h')
    expect([has('e'), has('h')]).toEqual([false, true])
    for (const bad of [undefined, 'me', 'enemy1']) expect(() => t.act('skill', bad)).toThrow(/skill/)
    t.battle.party.takeDamage('e', 1e12, 'enemy1')
    expect(() => t.act('skill', 'e')).toThrow(/downed/)
  })

  it('loses the Emanator when they go down', () => {
    const t = setup()
    t.act('skill', 'h')
    t.battle.party.takeDamage('h', 1e12, 'enemy1')
    expect(t.q('emanator_set')).toBe(false)
    expect(t.battle.timeline.modifiers.has('h', AEON_AHA_EMANATOR)).toBe(false)
  })
})

describe('the Ultimate and Faces of Elation', () => {
  it('200% on all plus 5 bounces of 60% (216% and 64.8% at E3)', () => {
    for (const [eidolon, expected] of [[0, 2 * 2 * 1000 + 5 * 600], [3, 2 * 2 * 1080 + 5 * 648]] as const) {
      const t = setup({ eidolon, enemies: 2 })
      t.fill()
      t.hits.length = 0
      t.act('ultimate')
      expect(total(t.hits)).toBeCloseTo(eidolon === 3 ? (2 * 2160 + 5 * 648) : expected, 6)
    }
  })

  it('advances Aha by 20% and puts the buff on before the damage', () => {
    const t = setup()
    t.fill()
    const during: boolean[] = []
    t.battle.timeline.bus.on('damageDealt', () => during.push(t.battle.timeline.modifiers.has('me', AEON_AHA_FACES)))
    t.act('ultimate')
    expect(during).toContain(true)
    expect(during).not.toContain(false)
    expect(t.battle.timeline.gauge(AHA)).toBeCloseTo(8000, 6)
  })

  it('lasts 3 of her turns, counted at their start; the turn it was used in does not count', () => {
    const t = setup()
    t.fill()
    t.turn('me', 'turnStart', 50)
    t.act('ultimate')
    t.turn('me', 'turnEnd', 50)
    for (const serial of [51, 52]) {
      t.turn('me', 'turnStart', serial)
      t.turn('me', 'turnEnd', serial)
    }
    t.turn('e', 'turnStart', 53)
    expect(t.conditionals().facesOfElation).toBe(true)
    expect(t.battle.elation.ascension).toEqual({ level: 1, refund: 0.1 })
    t.turn('me', 'turnStart', 54)
    expect(t.conditionals().facesOfElation).toBe(false)
    expect(t.battle.elation.ascension).toBeUndefined()
  })

  it('is level 2 of the ascension at E2 and level 1 before', () => {
    for (const [eidolon, level] of [[1, 1], [2, 2]] as const) {
      const t = setup({ eidolon })
      t.fill()
      t.act('ultimate')
      expect(t.battle.elation.ascension?.level).toBe(level)
    }
  })

  it('ends with her knockdown, with the ascension, the Emanator state and her Aha base SPD', () => {
    const t = setup()
    t.fill()
    t.act('skill', 'e')
    t.act('ultimate')
    t.battle.party.takeDamage('me', 1e12, 'enemy1')
    expect(t.battle.elation.ascension).toBeUndefined()
    expect(t.battle.timeline.modifiers.has('e', AEON_AHA_EMANATOR)).toBe(false)
    expect(t.battle.elation.ahaSpd()).toBeCloseTo(80 + 100 * 0.2, 9)
  })

  it('gives Aha her base SPD from the start', () => {
    const t = setup({ baseSpd: 114 })
    expect(t.battle.timeline.spd(AHA)).toBeCloseTo(114 + 114 * 0.2 + 100 * 0.1, 9)
  })
})

describe('the Talent', () => {
  const critDmg = (t: ReturnType<typeof setup>, u: string) => t.battle.timeline.modifiers.has(u, AEON_AHA_CRIT_DMG)

  it('fires when a gain reaches 40, not at 39; gives 1 Wishpower and everyone CRIT DMG; once until Aha`s turn ends', () => {
    const t = setup()
    t.battle.elation.gainPunchline(37)
    expect([t.battle.elation.punchline, t.wish(), critDmg(t, 'h')]).toEqual([39, 0, false])
    t.battle.elation.gainPunchline(1)
    expect([t.wish(), ...['me', 'e', 'h'].map((u) => critDmg(t, u))]).toEqual([1, true, true, true])
    expect(t.actions.map((a) => [a.action, a.kind])).toEqual([['talent_wishpower', 'trigger']])
    t.battle.elation.gainPunchline(5)
    t.turn('h', 'turnEnd')
    t.battle.elation.gainPunchline(5)
    expect(t.wish()).toBe(1)
    t.turn(AHA, 'turnEnd')
    expect(t.wish()).toBe(1)
    t.battle.elation.gainPunchline(5)
    expect(t.wish()).toBe(2)
  })

  it('a loss does not fire it', () => {
    const t = setup()
    t.battle.elation.gainPunchline(48)
    t.turn(AHA, 'turnEnd')
    t.battle.elation.losePunchline(5)
    expect(t.wish()).toBe(1)
  })

  it('waits for the action in progress to end', () => {
    const t = setup()
    const inside: boolean[] = []
    t.battle.performAction('h', 'skill', 'skill', () => {
      t.battle.elation.gainPunchline(50)
      inside.push(critDmg(t, 'h'))
    })
    expect([...inside, critDmg(t, 'h')]).toEqual([false, true])
    expect(t.actions.map((a) => a.action)).toEqual(['skill', 'talent_wishpower'])
  })

  it('lasts 3 of each ally`s turns, counted at their end', () => {
    const t = setup()
    t.battle.elation.gainPunchline(50)
    for (const serial of [1, 2]) t.turn('h', 'turnEnd', serial)
    t.turn('h', 'turnStart', 3)
    expect(critDmg(t, 'h')).toBe(true)
    t.turn('h', 'turnEnd', 3)
    expect([critDmg(t, 'h'), critDmg(t, 'e')]).toEqual([false, true])
  })

  it('44% at E5 is Fribbels`; the level below is injected only on who holds it', () => {
    const table = loadLevelTable('1511', 0) as LevelTable
    const levels = maxLevels(table, 0)
    const t = setup({ levels: new LevelView(table, { ...levels, abilities: { ...levels.abilities, talent: 6, skill: 6 } }, 0) })
    expect(asTeammate(t, 'h').injectedBuffs).toEqual([])
    t.battle.elation.gainPunchline(50)
    const state = asTeammate(t, 'h')
    expect(state.characterConditionals!.talentCdBuff).toBe(true)
    expect(state.injectedBuffs).toMatchObject([{ stat: 'CRIT_DMG', value: expect.closeTo(0.3 - 0.4, 9), target: 'team' }])
    t.act('skill', 'h')
    expect(asTeammate(t, 'h').injectedBuffs![0]).toMatchObject({ stat: 'ELATION', value: expect.closeTo(0.15 - 0.2, 9) })
  })
})

describe('the Elation Skill', () => {
  it('goes last, hits all for 60% and splits True DMG of 20% of the Instant`s damage, her own hit included', () => {
    const t = setup({ enemies: 2 })
    t.battle.elation.gainPunchline(8, 'me')
    t.battle.elation.takeTurn({ unit: AHA, serial: 1, index: 1, at: 0, cycle: 1 })
    expect(t.actions.map((a) => a.actor)).toEqual(['e', 'me'])
    // e: 1000 x 2; aha: 600 x 2; True: 20% of 3200 = 640, 320 each.
    expect(t.hits.filter((h) => h.kind === 'TRUE').map((h) => [h.ability, h.enemy, h.damage])).toEqual([
      [AEON_AHA_TRUE, 'enemy1', expect.closeTo(320, 9)],
      [AEON_AHA_TRUE, 'enemy2', expect.closeTo(320, 9)],
    ])
    expect(t.wish()).toBe(1)
  })

  it('outside an Instant deals no True DMG', () => {
    const t = setup()
    t.battle.elation.useElationSkill('me', 20)
    expect(t.hits.map((h) => h.kind)).toEqual([undefined])
    expect(t.requests.at(-1)!.attacker.characterConditionals!.punchlineStacks).toBe(20)
  })

  it('63% at E3, 66% at E5, and 25% True DMG at E4', () => {
    for (const [eidolon, hit, share] of [[3, 630, 0.2], [4, 630, 0.25], [5, 660, 0.25]] as const) {
      const t = setup({ eidolon })
      t.battle.elation.takeTurn({ unit: AHA, serial: 1, index: 1, at: 0, cycle: 1 })
      expect(t.hits.filter((h) => h.attacker === 'me')[0]!.damage).toBeCloseTo(hit, 9)
      expect(t.hits.find((h) => h.kind === 'TRUE')!.damage).toBeCloseTo(share * (1000 + hit), 9)
      expect(t.me.attackerState('enemy1').injectedBuffs![0]).toMatchObject({ stat: 'TRUE_DMG', value: -share, abilityKind: 'ELATION_SKILL' })
    }
    expect(aeonAhaScalings(0).trueShare).toBe(0.2)
  })
})

describe('what the kernel is told', () => {
  it('turns off the Fribbels approximations the kit deals itself', () => {
    const t = setup()
    expect(t.conditionals().traceFuaElationDmg).toBe(false)
    expect(asTeammate(t, 'e').characterConditionals!.elationSkillTrueDmg).toBe(false)
  })

  it('E4 adds the teammates` Certified Banger, over the slider`s end too; nothing before E4', () => {
    const t = setup({ eidolon: 4 })
    expect(t.conditionals()).toMatchObject({ e4TeammateCertifiedBangerStacks: 20, certifiedBangerStacks: 20, punchlineStacks: 0 })
    t.battle.elation.gainCertifiedBanger('e', 700)
    expect(t.conditionals()).toMatchObject({ e4TeammateCertifiedBangerStacks: 600, certifiedBangerStacks: 140, punchlineStacks: 120 })
    expect(setup({ eidolon: 3 }).conditionals().e4TeammateCertifiedBangerStacks).toBe(0)
  })

  it('E1 Merrymake only while she is on the field', () => {
    const t = setup({ eidolon: 1 })
    expect([t.conditionals().e1Merrymake, asTeammate(t, 'h').characterConditionals!.e1Merrymake]).toEqual([true, true])
    t.battle.party.takeDamage('me', 1e12, 'enemy1')
    expect(asTeammate(t, 'h').characterConditionals!.e1Merrymake).toBe(false)
    expect(setup().conditionals().e1Merrymake).toBe(false)
  })
})

describe('start of battle and E6', () => {
  it('advances her 30% (trace B3), and the Technique gives Aha a turn with a fixed 20', () => {
    const t = setup()
    const before = t.battle.timeline.gauge('me')
    t.me.onBattleStart!({ techniques: true })
    expect(t.battle.timeline.gauge('me')).toBeCloseTo(before - 3000, 6)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([AHA])
    const none = setup()
    none.me.onBattleStart!({ techniques: false })
    expect(none.battle.timeline.pendingExtraTurns()).toEqual([])
  })

  it('in a run: the Technique`s Instant counts 20 and consumes nothing', () => {
    const t = setup({ start: false })
    const starts: Array<{ punchline: number, extra: boolean }> = []
    t.battle.timeline.bus.on('ahaInstantStart', (s) => starts.push(s))
    const battle: Battle = battleOf(
      [memberOf('me', AeonAha, undefined, { baseSpd: 106 }), memberOf('e', mate('e', 'Elation'), undefined, { baseSpd: 100 })],
      [{ unit: 'me', use: 'basic', when: [] }, { unit: 'e', use: 'basic', when: [] }],
      fake().kernel,
      { start: { energy: 0, skillPoints: 3, techniques: true } },
    )
    battle.timeline.bus.on('ahaInstantStart', (s) => starts.push(s))
    const result = battle.run()
    expect(starts[0]).toMatchObject({ punchline: 20, extra: true, by: 'me' })
    expect(result.damageByAbility.me![AEON_AHA_TRUE]).toBeGreaterThan(0)
  })

  it('E6: the first Ultimate alone gives 100 Punchline and puts Aha`s turn now; the Talent follows the Ultimate', () => {
    const t = setup({ eidolon: 6 })
    t.fill()
    t.act('ultimate')
    expect(t.battle.elation.punchline).toBe(102)
    expect(t.battle.timeline.gauge(AHA)).toBeCloseTo(0, 6)
    expect(t.actions.slice(-2).map((a) => a.action)).toEqual(['ultimate', 'talent_wishpower'])
    t.fill()
    t.act('ultimate')
    expect(t.battle.elation.punchline).toBe(102)
    const e5 = setup({ eidolon: 5 })
    e5.fill()
    e5.act('ultimate')
    expect(e5.battle.elation.punchline).toBe(2)
  })
})

describe('two Elation characters in one battle', () => {
  it('runs: Skill, Instants with the teammate first, Ultimates, the refund while ascended', () => {
    const log: string[] = []
    const { kernel } = fake()
    const battle = battleOf(
      [{ ...memberOf('me', AeonAha, undefined, { baseSpd: 150 }), eidolon: 1 }, memberOf('e', mate('e', 'Elation', log), undefined, { baseSpd: 140 })],
      [
        { unit: 'me', use: 'ultimate', when: [] },
        { unit: 'me', use: 'skill', target: 'e', when: [] },
        { unit: 'me', use: 'basic', when: [] },
        { unit: 'e', use: 'basic', when: [] },
      ],
      kernel,
      { cycles: 5, start: { energy: 0, skillPoints: 5, techniques: true } },
    )
    const instants: Array<{ participants: readonly string[], punchline: number }> = []
    let refunded = 0
    battle.timeline.bus.on('ahaInstantEnd', (i) => {
      instants.push(i)
      if (battle.elation.ascension && battle.elation.punchline > 2) refunded++
    })
    const result = battle.run()
    expect(instants.length).toBeGreaterThan(3)
    for (const i of instants) expect(i.participants).toEqual(['e', 'me'])
    expect(result.actions.filter((a) => a.actor === 'me' && a.kind === 'ultimate').length).toBeGreaterThan(0)
    expect(refunded).toBeGreaterThan(0)
    expect(result.damageByAbility.e!.EXTRA).toBeGreaterThan(0)
  })
})

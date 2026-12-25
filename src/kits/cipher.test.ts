import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import { onSummonTurn } from '../battle/testing'
import type { BattleSetup, HitShape, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { isDefDownState } from '../equipment/defDownStates'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { B3_VULNERABILITY, Cipher, E1_BUFF, E2_VULNERABILITY, PATRON, SKILL_BUFF, WEAKEN } from './cipher'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% for every hit, whatever the state. BASIC has a second hit, E4's. */
function makeKernel(requests: DamageRequest[], spd: number): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(structuredClone(request))
      const hit = { damage: 1000, scaling: 1 }
      return fakeResult({ BASIC: [hit, hit], SKILL: [hit], ULT: [hit], FUA: [hit], BREAK: [{ damage: 0 }] }, { ...ZERO_STATS, SPD: spd })
    },
  }
}

type AllyMove = { kind: EngineEvents['actionUsed']['kind'], shape?: HitShape & { hit?: number } }
const MOVES: Record<string, AllyMove> = {
  basic: { kind: 'basic', shape: { shape: 'single', scaling: 1 } },
  aoe: { kind: 'skill', shape: { shape: 'aoe', scaling: 1 } },
  bounce: { kind: 'skill', shape: { shape: 'bounce', scaling: 1, hits: 1 } },
  buff: { kind: 'skill' },
  zone: { kind: 'trigger', shape: { shape: 'aoe', scaling: 1 } },
}
const allyKit: Kit = {
  characterId: '1308',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: Object.fromEntries(
      Object.entries(MOVES).map(([name, move]) => [name, {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, name, move.kind, () => {
            if (move.shape) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ hit: 0, ...move.shape }] })
          }),
      }]),
    ),
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const levelView = (eidolon: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1406', 0)!
  const levels = maxLevels(table, eidolon)
  change(levels)
  return new LevelView(table, levels, eidolon)
}

interface Options {
  eidolon?: number
  enemyCount?: number
  levels?: LevelView
  spd?: number
  pricedSpd?: number
  overrides?: Partial<BattleSetup>
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const spd = options.spd ?? 100
  const requests: DamageRequest[] = []
  const c: MemberSetup = {
    key: 'c',
    kit: Cipher,
    eidolon,
    affinitiveEidolon: false,
    ...(options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: spd },
    kernel: { unit: { characterId: '1406', lightConeId: '23043', eidolon, superimposition: 1 }, build: noBuild },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [c, ally],
    policy: [{ unit: 'c', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemyCount ?? 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests, options.pricedSpd ?? spd),
    ...options.overrides,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: false })

  const actions: EngineEvents['actionUsed'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))

  const me = battle.member('c').instance
  const read = (name: string) => me.quantities![name]!() as number
  const use = (name: string, target?: string) => me.actions[name]!.use(target)
  const act = (name: string) => battle.member('ally').instance.actions[name]!.use()
  const ult = (target?: string) => {
    battle.party.setEnergy('c', 130)
    use('ultimate', target)
  }
  const energy = () => battle.party.get('c').energy
  const [left, mid, right] = battle.enemies.ids as [string, string, string]
  const has = (enemy: string, name: string) => battle.timeline.modifiers.has(enemy, `${name}:c`)
  const conditionals = (enemy = battle.primary) => me.attackerState(enemy).characterConditionals!
  /** The damage of the last damageDealt events with this ability, by enemy. */
  const by = (ability: string) => dealt.filter((d) => d.ability === ability).map((d) => [d.enemy, d.damage])
  let turn = 1000
  /** The start and end of one of a unit's turns, as the timeline tells modifiers and listeners. */
  const passTurn = (unit: string) => {
    const info = { unit, serial: turn++, index: turn, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const names = () => actions.map((a) => a.action)
  return { battle, requests, actions, dealt, read, use, act, ult, energy, left, mid, right, has, conditionals, by, passTurn, names, instance: me }
}

const followUps = (t: ReturnType<typeof setup>) => t.names().filter((n) => n === 'talent_follow_up').length
const damageOf = (t: ReturnType<typeof setup>, name: string) => t.actions.filter((a) => a.action === name).map((a) => a.damage)

describe('Cipher: declaration', () => {
  it('is Nihility, Quantum, 130 energy', () => {
    expect([Cipher.path, Cipher.element, Cipher.maxEnergy, Cipher.abilityVersions]).toEqual(['Nihility', 'Quantum', 130, [0]])
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic: 100% on the primary, +20 energy, +1 SP, no FuA from herself', () => {
    const t = setup()
    t.use('basic')
    expect(t.by('BASIC')).toEqual([[t.mid, 1000]])
    expect([t.energy(), t.battle.skillPoints, followUps(t)]).toEqual([20, 4, 0])
  })

  it('Skill: 200% and 100% adjacent, 1 SP, +30, ATK buff and Weaken on the three', () => {
    const t = setup()
    t.use('skill')
    expect(t.by('SKILL')).toEqual([[t.left, 1000], [t.mid, 2000], [t.right, 1000]])
    expect([t.energy(), t.battle.skillPoints]).toEqual([30, 2])
    for (const enemy of [t.left, t.mid, t.right]) expect(t.has(enemy, WEAKEN)).toBe(true)
    expect(t.battle.timeline.modifiers.has('c', `${SKILL_BUFF}:c`)).toBe(true)
    expect(t.requests.at(-1)!.attacker.characterConditionals!.skillAtkBuff).toBe(true)
  })

  it('the Skill target becomes the only Patron', () => {
    const t = setup()
    expect([t.has(t.left, PATRON), t.has(t.mid, PATRON)]).toEqual([false, true])
    t.use('skill', t.left)
    expect([t.has(t.left, PATRON), t.has(t.mid, PATRON), t.has(t.right, PATRON)]).toEqual([true, false, false])
  })

  it('refuses an ally as the target', () => {
    const t = setup()
    expect(() => t.use('skill', 'ally')).toThrow(/not an enemy/)
  })

  it('the ATK buff and Weaken last 2 turns, counted at turn end', () => {
    const t = setup()
    t.use('skill')
    t.passTurn('c')
    expect(t.conditionals().skillAtkBuff).toBe(true)
    t.passTurn('c')
    expect(t.conditionals().skillAtkBuff).toBe(false)
    t.passTurn(t.mid)
    expect(t.has(t.mid, WEAKEN)).toBe(true)
    t.passTurn(t.mid)
    expect(t.has(t.mid, WEAKEN)).toBe(false)
  })

  it('counts them down at turn end, not turn start', () => {
    const t = setup()
    t.use('skill')
    for (const unit of ['c', t.mid]) {
      for (const serial of [1, 2]) t.battle.timeline.modifiers.tick({ unit, serial: 2000 + serial, index: serial, at: 0, cycle: 1 }, 'turnStart')
    }
    expect([t.conditionals().skillAtkBuff, t.has(t.mid, WEAKEN)]).toEqual([true, true])
  })

  it('cancels Fribbels\' extra 3% Skill ATK from E5 only while the buff is up', () => {
    const e5 = setup({ eidolon: 5 })
    expect(e5.instance.attackerState(e5.mid).injectedBuffs).toEqual([])
    e5.use('skill')
    expect(e5.instance.attackerState(e5.mid).injectedBuffs).toMatchObject([{ stat: 'ATK_PERCENT', target: 'self' }])
    expect(e5.instance.attackerState(e5.mid).injectedBuffs![0]!.value).toBeCloseTo(-0.03, 12)
    const e4 = setup({ eidolon: 4 })
    e4.use('skill')
    expect(e4.instance.attackerState(e4.mid).injectedBuffs).toEqual([])
  })
})

describe('Talent: the Follow-Up', () => {
  it('150% on the Patron after an ally attacks it: +5 energy, four hits, once', () => {
    const t = setup()
    t.act('basic')
    expect(followUps(t)).toBe(1)
    expect(damageOf(t, 'talent_follow_up')).toEqual([1500])
    expect(t.energy()).toBe(5)
    t.act('basic')
    expect(followUps(t)).toBe(1)
  })

  it('takes 60 toughness', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.mid)
    t.act('buff')
    expect(t.battle.enemies.toughness(t.mid)).toBe(before)
    t.act('basic')
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(60, 9)
  })

  it('resets at the start of her turn, not the ally\'s', () => {
    const t = setup()
    t.act('basic')
    t.passTurn('ally')
    t.act('basic')
    expect(followUps(t)).toBe(1)
    t.passTurn('c')
    t.act('basic')
    expect(followUps(t)).toBe(2)
  })

  it('does not fire when the Patron was not attacked, for a buff, or for a trigger', () => {
    const t = setup()
    t.use('skill', t.left)
    t.act('basic')
    t.act('buff')
    t.act('zone')
    expect(followUps(t)).toBe(0)
  })

  it('a bounce that may hit (1 in 3) uses a third of the turn\'s chance, and then a third of the rest', () => {
    const t = setup()
    t.act('bounce')
    expect(damageOf(t, 'talent_follow_up')[0]).toBeCloseTo(500, 9)
    t.act('bounce')
    expect(damageOf(t, 'talent_follow_up')[1]).toBeCloseTo(1500 * (2 / 3) * (1 / 3), 9)
    expect(t.read('talent_ready')).toBe(true)
    t.act('basic')
    expect(damageOf(t, 'talent_follow_up')[2]).toBeCloseTo(1500 * (4 / 9), 9)
    expect(t.read('talent_ready')).toBe(false)
  })

  it('a battle event (Lightning-Lord) sets off neither the Talent nor E4, and its damage still counts', () => {
    const t = setup({ eidolon: 4 })
    onSummonTurn(t.battle, 'ally', () =>
      t.battle.performAction('ally', 'lord', 'followUp', () =>
        t.battle.attack({ attacker: 'ally', ability: 'FUA', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })))
    expect(t.names()).toEqual(['lord'])
    expect(t.by('BASIC')).toEqual([])
    expect(t.read('tally')).toBeGreaterThan(0)
    // The turn's one Follow-Up is still there for a real ally's attack.
    t.act('basic')
    expect(t.names()).toContain('talent_follow_up')
  })

  it('E1: ATK +80% from the Follow-Up itself for 2 turns', () => {
    const t = setup({ eidolon: 1 })
    expect(t.conditionals().e1AtkBuff).toBe(false)
    t.act('basic')
    expect(t.requests.some((r) => r.attacker.characterConditionals?.e1AtkBuff === true)).toBe(true)
    t.passTurn('c')
    expect(t.battle.timeline.modifiers.has('c', `${E1_BUFF}:c`)).toBe(true)
    t.passTurn('c')
    expect(t.conditionals().e1AtkBuff).toBe(false)
  })

  it('a downed Cipher does nothing', () => {
    const t = setup()
    t.battle.party.takeDamage('c', 1e12, t.mid)
    t.act('basic')
    expect([followUps(t), t.read('tally'), t.has(t.mid, PATRON), t.has(t.mid, B3_VULNERABILITY)]).toEqual([0, 0, false, false])
  })
})

describe('Talent: the tally', () => {
  it('12% of the damage to the Patron, her own Follow-Up included', () => {
    const t = setup()
    t.act('basic')
    expect(t.read('tally')).toBeCloseTo(120 + 0.12 * 1500, 9)
  })

  it('B2: 8% of the damage to other enemies; none without it', () => {
    const t = setup()
    t.use('skill')
    // 2000 x 12% + 2 x 1000 x 8%
    expect(t.read('tally')).toBeCloseTo(400, 9)
    const without = setup({ levels: levelView(0, (l) => { l.majorTraces[1] = false }) })
    without.use('skill')
    expect(without.read('tally')).toBeCloseTo(240, 9)
  })

  it('skips True DMG', () => {
    const t = setup()
    t.battle.dealFlatDamage({ attacker: 'ally', enemy: t.mid, amount: 5000, kind: 'TRUE', label: 'x' })
    expect(t.read('tally')).toBe(0)
  })

  it.each([
    [139, 1],
    [140, 1.5],
    [169, 1.5],
    [170, 2],
  ])('B1: at SPD %d the tally is x%d', (spd, factor) => {
    const t = setup({ spd })
    t.use('basic')
    expect(t.read('tally')).toBeCloseTo(120 * factor, 9)
  })

  it('B1 locked: no SPD bonus and no CRIT Rate switch', () => {
    const t = setup({ spd: 170, levels: levelView(0, (l) => { l.majorTraces[0] = false }) })
    t.use('basic')
    expect(t.read('tally')).toBeCloseTo(120, 9)
    expect(t.conditionals().spdBasedBuffs).toBe(false)
  })

  it('stops when the kernel and the timeline disagree about a threshold', () => {
    const t = setup({ spd: 170, pricedSpd: 160 })
    expect(() => t.act('basic')).toThrow(/Empyrean Strides/)
  })

  it('E1: x1.5', () => {
    const t = setup({ eidolon: 1 })
    t.use('basic')
    expect(t.read('tally')).toBeCloseTo(180, 9)
  })

  it('E1: her Follow-Up gets no E6 extra', () => {
    const t = setup({ eidolon: 1 })
    t.act('basic')
    expect(t.read('tally')).toBeCloseTo(1.5 * 0.12 * (1000 + 1500), 9)
  })

  it('E6: 16% more for her Follow-Up only', () => {
    const t = setup({ eidolon: 6 })
    t.act('basic')
    // E1 x1.5; E4 adds 500 (12%) after the ally and after the FuA; FuA 1650 at 28%.
    expect(t.read('tally')).toBeCloseTo(1.5 * (0.12 * 1000 + 0.12 * 500 + 0.28 * 1650 + 0.12 * 500), 9)
  })
})

describe('Ultimate', () => {
  it('needs 130 energy, then sets it to 5 and moves the Patron', () => {
    const t = setup()
    t.battle.party.setEnergy('c', 129)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.ult(t.left)
    expect([t.energy(), t.has(t.left, PATRON), t.has(t.mid, PATRON)]).toEqual([5, true, false])
  })

  it('deals the Quantum hits and both True DMG shares from the live tally, then clears it', () => {
    const t = setup()
    t.act('basic') // tally 300
    t.dealt.length = 0
    t.ult()
    // 25% of 300 + 144 (main hit 1200 at 12%)
    const first = 0.25 * 444
    // then 400 on each: 48 + 32 + 32 = 112
    const each = (0.75 * 556) / 3
    expect(t.by('ULT')).toEqual([[t.mid, 1200], [t.left, 400], [t.mid, 400], [t.right, 400]])
    const trueHits = t.by('ULT_TRUE_DMG')
    expect(trueHits.map(([enemy]) => enemy)).toEqual([t.mid, t.mid, t.left, t.right])
    expect(trueHits[0]![1]).toBeCloseTo(first, 9)
    for (const [, damage] of trueHits.slice(1)) expect(damage).toBeCloseTo(each, 9)
    expect(t.dealt.filter((d) => d.ability === 'ULT_TRUE_DMG').every((d) => d.kind === 'TRUE')).toBe(true)
    expect(t.read('tally')).toBe(0)
  })

  it('splits the 75% over two targets at an edge and all to one enemy alone', () => {
    const edge = setup()
    edge.ult(edge.left)
    expect(edge.by('ULT_TRUE_DMG')).toHaveLength(3)
    const alone = setup({ enemyCount: 1 })
    alone.ult()
    expect(alone.by('ULT_TRUE_DMG')[1]![1]).toBeCloseTo(0.75 * 0.12 * 1600, 9)
  })

  it('takes 90 and 60 toughness', () => {
    const t = setup()
    const left = t.battle.enemies.toughness(t.left)
    const mid = t.battle.enemies.toughness(t.mid)
    t.ult()
    expect(mid - t.battle.enemies.toughness(t.mid)).toBeCloseTo(Math.min(mid, 90), 9)
    expect(left - t.battle.enemies.toughness(t.left)).toBeCloseTo(60, 9)
  })

  it('E6 keeps 20% of the cleared tally', () => {
    const t = setup({ eidolon: 6, enemyCount: 1 })
    t.ult()
    // x1.5: main 1320 at 12%, blast 440 at 12%; then E4's 500 goes into the new tally.
    expect(t.read('tally')).toBeCloseTo(0.2 * 1.5 * 0.12 * 1760 + 1.5 * 0.12 * 500, 9)
  })

  it('does not set off her own Follow-Up', () => {
    const t = setup()
    t.ult()
    expect(followUps(t)).toBe(0)
  })
})

describe('Eidolons E2 and E4', () => {
  it('E2: her hits put the vulnerability on before the damage, for 2 enemy turns', () => {
    const t = setup({ eidolon: 2 })
    t.use('basic')
    expect(t.requests.at(-1)!.attacker.characterConditionals!.e2Vulnerability).toBe(true)
    expect([t.has(t.mid, E2_VULNERABILITY), t.has(t.left, E2_VULNERABILITY)]).toEqual([true, false])
    expect(t.instance.teammateState(t.battle.member('ally'), t.mid).characterConditionals!.e2Vulnerability).toBe(true)
    t.passTurn(t.mid)
    expect(t.has(t.mid, E2_VULNERABILITY)).toBe(true)
    t.passTurn(t.mid)
    expect(t.has(t.mid, E2_VULNERABILITY)).toBe(false)
  })

  it('E2: not below E2', () => {
    const t = setup({ eidolon: 1 })
    t.use('skill')
    expect([t.has(t.mid, E2_VULNERABILITY), t.conditionals().e2Vulnerability]).toEqual([false, false])
  })

  it('E4: 50% after an ally attack, her own too, priced as the second Basic hit', () => {
    const t = setup({ eidolon: 4 })
    t.use('basic')
    // the Basic ATK 1100 (E3) and E4's 500
    expect(t.by('BASIC').map(([, d]) => d)).toEqual([expect.closeTo(1100, 6), 500])
    expect(t.requests.some((r) => r.attacker.characterConditionals?.e4AdditionalDmg === true)).toBe(true)
    expect(t.conditionals().e4AdditionalDmg).toBe(false)
    expect(t.actions.at(-1)!.damage).toBeCloseTo(1600, 6)
  })

  it('E4: scaled by the chance to hit, and not below E4', () => {
    const t = setup({ eidolon: 4 })
    t.act('bounce')
    expect(t.by('BASIC').some(([, d]) => Math.abs((d as number) - 500 / 3) < 1e-6)).toBe(true)
    const e3 = setup({ eidolon: 3 })
    e3.use('basic')
    expect(e3.by('BASIC')).toHaveLength(1)
  })
})

describe('Traces, eidolon switches and levels', () => {
  it('B3: +40% on every enemy from the start, CRIT DMG switch; off when locked', () => {
    const t = setup()
    for (const enemy of [t.left, t.mid, t.right]) expect(t.has(enemy, B3_VULNERABILITY)).toBe(true)
    expect([t.conditionals().vulnerability, t.conditionals().fuaCdBoost, t.conditionals().e6FuaDmg]).toEqual([true, true, false])
    const locked = setup({ levels: levelView(0, (l) => { l.majorTraces[2] = false }) })
    expect([locked.conditionals().vulnerability, locked.conditionals().fuaCdBoost]).toEqual([false, false])
    expect(setup({ eidolon: 6 }).conditionals().e6FuaDmg).toBe(true)
  })

  it('max multiples by eidolon', () => {
    const t = setup({ eidolon: 5, enemyCount: 1 })
    t.use('skill')
    t.act('basic')
    expect(t.by('SKILL')[0]![1]).toBeCloseTo(2200, 6)
    expect(damageOf(t, 'talent_follow_up')[0]).toBeCloseTo(1650 + 500, 6)
  })

  it('lower ability levels scale each multiple by the level table', () => {
    const t = setup({ levels: levelView(0, (l) => Object.assign(l.abilities, { basic: 1, skill: 1, ult: 1, talent: 1 })) })
    t.use('basic')
    t.use('skill')
    t.act('basic')
    t.ult()
    expect(t.by('BASIC')[0]![1]).toBeCloseTo(500, 6)
    expect(t.by('SKILL').map(([, d]) => d)).toEqual([expect.closeTo(500, 6), expect.closeTo(1000, 6), expect.closeTo(500, 6)])
    expect(damageOf(t, 'talent_follow_up')[0]).toBeCloseTo(750, 6)
    expect(t.by('ULT').map(([, d]) => d)).toEqual([600, 200, 200, 200].map((d) => expect.closeTo(d, 6)))
  })

  it('the Patron goes to the enemy with the most Max HP', () => {
    const t = setup()
    t.battle.enemyHp = ((enemy: string) => ({ current: 1, max: enemy === t.right ? 2 : 1 })) as Battle['enemyHp']
    t.instance.onBattleStart!({ techniques: false })
    expect([t.has(t.right, PATRON), t.has(t.mid, PATRON)]).toEqual([true, false])
  })

  it('the DEF-down list knows the light cone\'s states', () => {
    for (const id of ['lightcone.23043.bamboozle', 'lightcone.23043.theft']) {
      expect(isDefDownState({ id, debuff: true } as never)).toBe(true)
    }
  })
})

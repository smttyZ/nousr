import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { Mydei, mydeiScalings } from './mydei'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** Below 4000 + 100, so B3 gives nothing unless a test asks for more. */
const HP = 4000

/** 1,000 damage per 100%. Max HP in the stats follows Fribbels' +50% in Vendetta. */
function makeKernel(requests: DamageRequest[], hp: number, ohb: number): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      const fury = request.attacker.characterConditionals?.vendettaState === true
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, BREAK: [{ damage: 100 }] }, { ...ZERO_STATS, HP: hp * (fury ? 1.5 : 1), OHB: ohb })
    },
  }
}

const allyKit: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, kit: Kit, characterId: string, eidolon: number, maxHp: number): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
})

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  levels?: LevelView
  hp?: number
  ohb?: number
  techniques?: boolean
  /** Run the battle-start effects (default yes). */
  begin?: boolean
}

function setup(options: Options = {}) {
  const { eidolon = 0, levels, hp = HP, ohb = 0, techniques = false, begin = true, ...overrides } = options
  const requests: DamageRequest[] = []
  const m = { ...member('m', Mydei, '1404', eidolon, hp), ...(levels && { levels }) }
  const cy = member('cy', allyKit, '1415', 0, 100_000)
  const battle = new Battle({
    members: [m, cy],
    policy: [
      { unit: 'm', use: 'skill', when: [] },
      { unit: 'cy', use: 'basic', when: [] },
    ],
    profile,
    enemyCount: 5,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques },
    kernel: makeKernel(requests, hp, ohb),
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const instance = battle.member('m').instance
  if (begin) instance.onBattleStart?.({ techniques })
  const use = (name: string) => instance.actions[name]!.use()
  const can = (name: string) => instance.actions[name]!.canUse()
  const me = () => battle.party.get('m')
  const q = (name: string) => instance.quantities![name]!()
  const charge = () => q('charge') as number
  const fury = () => q('vendetta') as boolean
  const ult = () => {
    battle.party.setEnergy('m', 160)
    use('ultimate')
  }
  const ally = () => battle.member('cy').instance.actions.basic!.use()
  let serial = 1000
  const info = (unit: string): TurnInfo => ({ unit, serial: ++serial, index: serial, at: 0, cycle: 1 })
  const endTurn = (unit: string) => {
    const t = info(unit)
    battle.timeline.bus.emit('turnEnd', t)
    battle.timeline.modifiers.tick(t, 'turnEnd')
  }
  const startTurn = (unit: string) => {
    const t = info(unit)
    battle.timeline.bus.emit('turnStart', t)
    battle.timeline.modifiers.tick(t, 'turnStart')
  }
  /** An enemy's hit that costs `share` of Max HP, then the end of its turn. */
  const hurt = (share: number) => {
    battle.party.takeDamage('m', share * me().maxHp, 'enemy1')
    endTurn('enemy1')
  }
  /** Takes the queued extra turn, using the Skill in it. */
  const extraTurn = () => {
    expect(battle.timeline.pendingExtraTurns()).toContain('m')
    battle.timeline.step(() => use('skill'))
  }
  /** Gets him into Vendetta from any state: an enemy hit for enough Charge, leaving HP full. */
  const enter = () => {
    const half = (100 - charge()) / 200
    battle.party.gainHp('m', me().maxHp)
    battle.party.takeDamage('m', half * me().maxHp, 'enemy1')
    battle.party.gainHp('m', me().maxHp)
    hurt(half)
    expect(fury()).toBe(true)
    battle.party.gainHp('m', me().maxHp)
  }
  const scalings = () => dealt.filter((d) => d.attacker === 'm').map((d) => d.scaling)
  const last = () => actions[actions.length - 1]!
  const gauge = () => battle.timeline.order().find((o) => o.unit === 'm')!.av
  return { battle, instance, requests, dealt, actions, use, can, me, q, charge, fury, ult, ally, startTurn, endTurn, hurt, extraTurn, enter, scalings, last, gauge }
}

const conditionals = (t: { instance: { attackerState(enemy: string): { characterConditionals?: Record<string, unknown> } } }) =>
  t.instance.attackerState('enemy1').characterConditionals!

describe('Mydei: values from the in-game text', () => {
  it('E0, E3 (Skill and Basic), E5 (Ultimate and Talent)', () => {
    const e0 = {
      basic: 0.5, skill: 0.9, skillAdjacent: 0.5, kingslayer: 1.1, kingslayerAdjacent: 0.66, godslayer: 2.8, godslayerAdjacent: 1.68,
      ult: 1.6, ultAdjacent: 1, ultHeal: 0.2, vendettaHeal: 0.25,
    }
    const e3 = {
      ...e0, basic: 0.55, skill: 0.99, skillAdjacent: 0.55, kingslayer: 1.21, kingslayerAdjacent: 0.726, godslayer: 3.08,
      godslayerAdjacent: 1.848,
    }
    expect(mydeiScalings(0)).toEqual(e0)
    expect(mydeiScalings(3)).toEqual(e3)
    expect(mydeiScalings(5)).toEqual({ ...e3, ult: 1.728, ultAdjacent: 1.08, ultHeal: 0.21, vendettaHeal: 0.27 })
  })
})

describe('Mydei: outside Vendetta', () => {
  it('Basic ATK: +1 SP, +20 energy, one hit of 50%', () => {
    const t = setup()
    t.use('basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.me().energy).toBe(20)
    expect(t.scalings()).toEqual([0.5])
  })

  it('Skill: no SP, half of current HP, blast, +30 energy, the HP counted as Charge', () => {
    const t = setup()
    t.use('skill')
    expect(t.battle.skillPoints).toBe(3)
    expect(t.me().hp).toBeCloseTo(2000, 6)
    expect(t.me().energy).toBe(30)
    expect(t.scalings()).toEqual([0.5, 0.9, 0.5])
    expect(t.charge()).toBeCloseTo(50, 9)
    t.use('skill')
    expect(t.me().hp).toBeCloseTo(1000, 6)
    expect(t.charge()).toBeCloseTo(75, 9)
    expect(t.fury()).toBe(false)
  })

  it('enters Vendetta after the action that reaches 100 Charge: -100, Max HP +50%, DEF 0, heal 25%, advance 100%', () => {
    const t = setup()
    t.hurt(0.6)
    expect(t.fury()).toBe(false)
    t.battle.party.gainHp('m', HP)
    const seen: boolean[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.fury()))
    // 60 + 50 from the Skill's HP cost. The Skill itself is not yet in Vendetta.
    t.use('skill')
    expect(seen).toEqual([false, false, false])
    expect(t.fury()).toBe(true)
    expect(t.charge()).toBeCloseTo(10, 9)
    expect(t.me().maxHp).toBeCloseTo(6000, 6)
    expect(t.me().def).toBe(0)
    // 2000 left, +2000 from the Max HP, then 25% of 6000.
    expect(t.me().hp).toBeCloseTo(5500, 6)
    expect(t.gauge()).toBe(0)
    expect([...t.actions].sort((a, b) => a.serial - b.serial).map((a) => [a.action, a.kind])).toEqual([['skill', 'skill'], ['vendetta', 'trigger']])
  })

  it('a Charge gained in an enemy turn is spent when that turn ends', () => {
    const t = setup()
    t.battle.party.takeDamage('m', HP * 0.99, 'enemy1')
    t.battle.party.gainHp('m', HP)
    t.battle.party.takeDamage('m', HP * 0.01, 'enemy1')
    expect(t.fury()).toBe(false)
    t.endTurn('enemy1')
    expect(t.fury()).toBe(true)
    expect(t.charge()).toBeCloseTo(0, 9)
  })

  it('an action inside another action does not let the entry in early', () => {
    const t = setup()
    let inside: boolean | undefined
    t.battle.performAction('cy', 'outer', 'skill', () => {
      t.battle.party.consumeHp('m', HP * 0.6, 'cy')
      t.battle.party.gainHp('m', HP)
      t.battle.party.consumeHp('m', HP * 0.6, 'cy')
      t.battle.performAction('cy', 'inner', 'trigger', () => {})
      inside = t.fury()
    })
    expect(inside).toBe(false)
    expect(t.fury()).toBe(true)
  })

  it('does not enter with a killing blow', () => {
    const t = setup()
    t.hurt(1.5)
    expect(t.me().downed).toBe(true)
    expect(t.fury()).toBe(false)
  })

  it('Charge is capped at 200', () => {
    const t = setup()
    t.battle.party.takeDamage('m', HP - 1, 'enemy1')
    t.battle.party.gainHp('m', HP)
    t.battle.party.takeDamage('m', HP - 1, 'enemy1')
    t.battle.party.gainHp('m', HP)
    t.battle.party.takeDamage('m', HP - 1, 'enemy1')
    expect(t.charge()).toBe(200)
  })
})

describe('Mydei: Vendetta', () => {
  it('Basic ATK is off; the Skill is Kingslayer: 35% current HP, 110% / 66%, +30 energy, no SP', () => {
    const t = setup()
    t.enter()
    expect(t.can('basic')).toBe(false)
    expect(t.can('skill')).toBe(true)
    const energy = t.me().energy
    t.use('skill')
    expect(t.last().action).toBe('kingslayer')
    expect(t.me().hp).toBeCloseTo(6000 * 0.65, 6)
    expect(t.me().energy - energy).toBe(30)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.scalings()).toEqual([0.66, 1.1, 0.66])
    expect(t.charge()).toBeCloseTo(35, 9)
    expect(conditionals(t)).toMatchObject({ vendettaState: true, skillEnhances: 1, e4CdBuff: true, cyreneSpecialEffect: false })
  })

  it('at 150 Charge: an extra turn with Godslayer, which costs 150 and gains none', () => {
    const t = setup()
    t.enter()
    t.hurt(0.8)
    t.battle.party.gainHp('m', 6000)
    t.hurt(0.69)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
    t.hurt(0.02)
    expect(t.charge()).toBeCloseTo(151, 9)
    expect(t.q('godslayer_pending')).toBe(true)
    t.hurt(0.01)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual(['m'])
    const energy = t.me().energy
    const hp = t.me().hp
    const during: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => during.push(conditionals(t)))
    t.extraTurn()
    expect(t.last().action).toBe('godslayer')
    expect(t.charge()).toBeCloseTo(2, 9)
    expect(t.me().hp).toBe(hp)
    expect(t.me().energy - energy).toBe(10)
    expect(t.scalings()).toEqual([1.68, 2.8, 1.68])
    expect(t.q('godslayer_pending')).toBe(false)
    expect(during[0]).toMatchObject({ skillEnhances: 2, cyreneSpecialEffect: false })
  })

  it('HP lost while Godslayer is used gives no Charge', () => {
    const t = setup()
    t.enter()
    t.hurt(0.8)
    t.battle.party.gainHp('m', 6000)
    t.hurt(0.8)
    const before = t.charge()
    t.battle.timeline.bus.on('damageDealt', () => t.battle.party.consumeHp('m', 10, 'cy'))
    t.extraTurn()
    expect(t.charge()).toBeCloseTo(before - 150, 9)
  })

  it('a regular turn with a Godslayer still queued is Kingslayer', () => {
    const t = setup()
    t.enter()
    t.hurt(0.8)
    t.battle.party.gainHp('m', 6000)
    t.hurt(0.8)
    t.use('skill')
    expect(t.last().action).toBe('kingslayer')
    expect(t.q('godslayer_pending')).toBe(true)
  })

  it('Ultimate: heal 20%, +20 Charge, blast, Taunt on three enemies for 2 of their turns', () => {
    const t = setup()
    t.hurt(0.5)
    t.battle.party.setEnergy('m', 160)
    t.use('ultimate')
    expect(t.me().energy).toBe(5)
    expect(t.me().hp).toBeCloseTo(2800, 6)
    expect(t.charge()).toBeCloseTo(70, 9)
    expect(t.scalings()).toEqual([1, 1.6, 1])
    const taunted = () => t.battle.enemies.ids.filter((id) => t.battle.timeline.modifiers.has(id, 'mydei.taunt:m'))
    expect(taunted()).toEqual(['enemy2', 'enemy3', 'enemy4'])
    t.startTurn('enemy3')
    t.endTurn('enemy3')
    expect(taunted()).toContain('enemy3')
    t.startTurn('enemy3')
    expect(taunted()).toContain('enemy3')
    t.endTurn('enemy3')
    expect(taunted()).not.toContain('enemy3')
  })

  it('Ultimate is ready at 160 energy only', () => {
    const t = setup()
    t.battle.party.setEnergy('m', 159)
    expect(t.can('ultimate')).toBe(false)
    t.battle.party.setEnergy('m', 160)
    expect(t.can('ultimate')).toBe(true)
  })

  it('HP an ally spends for him counts, without the enemy ratio', () => {
    const t = setup({ hp: 8000 })
    t.battle.party.consumeHp('m', 800, 'cy')
    expect(t.charge()).toBeCloseTo(10, 9)
    // 4000 excess HP: +100% from enemy damage.
    t.battle.party.takeDamage('m', 800, 'enemy1')
    expect(t.charge()).toBeCloseTo(30, 9)
  })
})

describe('Mydei: killing blows', () => {
  const die = (t: ReturnType<typeof setup>) => t.hurt(2)

  it('B1: three times he is healed to 50% and stays in Vendetta with his Charge; the fourth ends it', () => {
    const t = setup()
    t.enter()
    for (let i = 0; i < 3; i++) {
      die(t)
      expect(t.fury()).toBe(true)
      expect(t.me().hp).toBeCloseTo(3000, 6)
      expect(t.q('revives')).toBe(2 - i)
      expect(t.charge()).toBeGreaterThan(0)
    }
    die(t)
    expect(t.me().downed).toBe(false)
    expect(t.fury()).toBe(false)
    expect(t.charge()).toBe(0)
    // Healed to 50% of the Vendetta Max HP (3000), then Max HP and DEF go back.
    expect(t.me().maxHp).toBeCloseTo(4000, 6)
    expect(t.me().hp).toBeCloseTo(3000, 6)
    expect(t.me().def).toBe(1000)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
    die(t)
    expect(t.me().downed).toBe(true)
  })

  it('without B1 the first killing blow ends Vendetta and drops the queued Godslayer', () => {
    const t = setup({ levels: unlocked([false, true, true]) })
    t.enter()
    die(t)
    expect(t.fury()).toBe(false)
    expect(t.q('godslayer_pending')).toBe(false)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
    expect(t.me().hp).toBeCloseTo(3000, 6)
  })

  it('the B1 revive keeps the Godslayer the blow earned', () => {
    const t = setup()
    t.enter()
    die(t)
    expect(t.charge()).toBe(100)
    die(t)
    expect(t.q('godslayer_pending')).toBe(true)
  })
})

const table = loadLevelTable('1404', 0)!
function unlocked(major: [boolean, boolean, boolean]): LevelView {
  const levels = maxLevels(table, 0)
  return new LevelView(table, { ...levels, majorTraces: major }, 0)
}

describe('Mydei: B3 Bloodied Chiton', () => {
  const crit = (t: ReturnType<typeof setup>) => {
    t.use('basic')
    return t.requests[t.requests.length - 1]!.injectedBuffs?.find((b) => b.stat === 'CRIT_RATE')?.value ?? 0
  }

  it('CRIT Rate 1.2% per 100 Max HP above 4000, at most 48%; Fribbels\' own switch off', () => {
    expect(crit(setup({ hp: 4000 }))).toBe(0)
    expect(crit(setup({ hp: 4099 }))).toBe(0)
    expect(crit(setup({ hp: 5050 }))).toBeCloseTo(0.12, 12)
    expect(crit(setup({ hp: 12_000 }))).toBeCloseTo(0.48, 12)
    const t = setup({ hp: 8000 })
    crit(t)
    expect(conditionals(t).hpToCrConversion).toBe(false)
  })

  it('is fixed at battle start: the Vendetta Max HP does not add to it', () => {
    const t = setup({ hp: 5000 })
    t.enter()
    t.use('skill')
    expect(t.instance.attackerState('enemy1').injectedBuffs![0]!.value).toBeCloseTo(0.12, 12)
  })

  it('raises healing from himself by 0.75% per 100, with Outgoing Healing Boost', () => {
    const t = setup({ hp: 8000, ohb: 0.1 })
    t.battle.party.consumeHp('m', 4000, 'cy')
    t.ult()
    expect(t.me().hp).toBeCloseTo(4000 + 8000 * 0.2 * 1.4, 6)
  })

  it('locked B3 gives nothing', () => {
    expect(crit(setup({ hp: 8000, levels: unlocked([true, true, false]) }))).toBe(0)
  })
})

describe('Mydei: eidolons', () => {
  it('E1: Godslayer hits every enemy for 310%', () => {
    const t = setup({ eidolon: 1 })
    t.enter()
    t.hurt(0.8)
    t.battle.party.gainHp('m', 6000)
    t.hurt(0.8)
    t.extraTurn()
    expect(t.scalings()).toHaveLength(5)
    for (const x of t.scalings()) expect(x).toBeCloseTo(3.1, 12)
  })

  it('E2: in Vendetta 40% of healing becomes Charge, at most 40 between actions, overheal counted', () => {
    const t = setup({ eidolon: 2 })
    t.battle.party.heal('m', 4000, 'cy')
    expect(t.charge()).toBe(0)
    t.enter()
    // The entry heal of 25% gave 10.
    t.ally()
    const before = t.charge()
    t.battle.party.heal('m', 0.5 * 6000, 'cy')
    expect(t.charge() - before).toBeCloseTo(20, 9)
    t.battle.party.heal('m', 6000, 'cy')
    expect(t.charge() - before).toBeCloseTo(40, 9)
    t.battle.party.heal('m', 6000, 'cy')
    expect(t.charge() - before).toBeCloseTo(40, 9)
    t.ally()
    t.battle.party.heal('m', 600, 'cy')
    expect(t.charge() - before).toBeCloseTo(44, 9)
    t.battle.party.heal('m', 6000, 'cy')
    t.endTurn('cy')
    t.battle.party.heal('m', 600, 'cy')
    expect(t.charge() - before).toBeCloseTo(84, 9)
  })

  it('E2: the entry heal converts; E0 converts nothing', () => {
    for (const [eidolon, expected] of [[2, 10], [0, 0]] as const) {
      const t = setup({ eidolon })
      t.enter()
      expect(t.charge()).toBeCloseTo(expected, 6)
    }
  })

  it('E4: in Vendetta, 10% Max HP after an enemy hit, by the chance he was hit; CRIT DMG only in Vendetta', () => {
    const t = setup({ eidolon: 4 })
    const hit = (hits: number) => t.battle.timeline.bus.emit('allyHit', { unit: 'm', enemy: 'enemy1', attack: 'x', hits, damage: 1 })
    t.battle.party.consumeHp('m', 2000, 'cy')
    hit(1)
    expect(t.me().hp).toBe(2000)
    t.use('basic')
    expect(conditionals(t).e4CdBuff).toBe(false)
    t.enter()
    t.battle.party.consumeHp('m', 3000, 'cy')
    hit(0.5)
    expect(t.me().hp).toBeCloseTo(3300, 6)
    hit(3)
    expect(t.me().hp).toBeCloseTo(3900, 6)
  })

  it('E6: Vendetta from the start at AV 0, Godslayer at 100; with the Technique, 50 Charge left', () => {
    const t = setup({ eidolon: 6 })
    expect(t.fury()).toBe(true)
    // The entry heal of 27% converts too (E6 includes E2): 10.8.
    expect(t.charge()).toBeCloseTo(10.8, 9)
    expect(t.gauge()).toBe(0)
    t.hurt(0.88)
    expect(t.q('godslayer_pending')).toBe(false)
    t.battle.party.gainHp('m', 6000)
    t.hurt(0.02)
    t.extraTurn()
    expect(t.charge()).toBeCloseTo(0.8, 9)
    expect(setup({ eidolon: 6, techniques: true }).charge()).toBeCloseTo(60.8, 9)
  })

  it('E6: 200 Charge gives two Godslayers in a row', () => {
    const t = setup({ eidolon: 6 })
    for (let i = 0; i < 2; i++) {
      t.battle.party.takeDamage('m', 5999, 'enemy1')
      t.battle.party.gainHp('m', 6000)
    }
    t.extraTurn()
    t.extraTurn()
    expect(t.actions.filter((a) => a.action === 'godslayer')).toHaveLength(2)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
  })
})

describe('Mydei: Technique and Cyrene', () => {
  it('Technique: 50 Charge and Taunt on every enemy for one of its turns', () => {
    const t = setup({ techniques: true })
    expect(t.charge()).toBe(50)
    const taunted = () => t.battle.enemies.ids.filter((id) => t.battle.timeline.modifiers.has(id, 'mydei.taunt:m')).length
    expect(taunted()).toBe(5)
    t.startTurn('enemy1')
    expect(taunted()).toBe(5)
    t.endTurn('enemy1')
    expect(taunted()).toBe(4)
  })

  it('Ode in Vendetta: one free Godslayer in an extra turn, the CRIT DMG only for it', () => {
    const t = setup()
    t.enter()
    t.battle.setCyreneEffect('m', true, 'cy')
    t.ally()
    expect(t.battle.timeline.pendingExtraTurns()).toEqual(['m'])
    const charge = t.charge()
    const during: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => during.push(conditionals(t)))
    t.extraTurn()
    expect(t.last().action).toBe('godslayer')
    expect(t.charge()).toBe(charge)
    expect(during[0]).toMatchObject({ cyreneSpecialEffect: true, skillEnhances: 2 })
    t.use('skill')
    expect(conditionals(t).cyreneSpecialEffect).toBe(false)
    t.ally()
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
  })

  it('Ode outside Vendetta: advance 100%, once', () => {
    const t = setup()
    t.battle.setCyreneEffect('m', true, 'cy')
    t.ally()
    expect(t.gauge()).toBe(0)
    t.battle.timeline.delay('m', 1)
    t.ally()
    expect(t.gauge()).toBeGreaterThan(0)
  })
})

describe('Mydei in a whole run', () => {
  it('runs three cycles with a policy and uses Godslayer', () => {
    const t = setup({ eidolon: 6, begin: false, techniques: true })
    const result = t.battle.run()
    expect(result).toBeDefined()
    const names = t.actions.filter((a) => a.actor === 'm').map((a) => a.action)
    expect(names).toContain('kingslayer')
    expect(names).toContain('godslayer')
  })
})

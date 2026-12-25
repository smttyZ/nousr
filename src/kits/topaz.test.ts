import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitShape, MemberSetup } from '../battle/battle'
import { onSummonTurn } from '../battle/testing'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import { NUMBY_SPD, PROOF_OF_DEBT, Topaz, topazScalings } from './topaz'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% of the scaling stat for every hit, whatever the state. */
function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(structuredClone(request))
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 0 }] })
    },
  }
}

type AllyMove = { kind: EngineEvents['actionUsed']['kind'], shape?: HitShape }
const MOVES: Record<string, AllyMove> = {
  basic: { kind: 'basic', shape: { shape: 'single', scaling: 1 } },
  skill: { kind: 'skill', shape: { shape: 'single', scaling: 1 } },
  ult: { kind: 'ultimate', shape: { shape: 'single', scaling: 1 } },
  fua: { kind: 'followUp', shape: { shape: 'single', scaling: 1 } },
  bounce: { kind: 'followUp', shape: { shape: 'bounce', scaling: 1, hits: 1 } },
  buff: { kind: 'skill' },
  zone: { kind: 'trigger', shape: { shape: 'aoe', scaling: 1 } },
}

const allyKit = (characterId: string): Kit => ({
  characterId,
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: Object.fromEntries(Object.entries(MOVES).map(([name, move]) => [name, {
      kind: 'basic' as const,
      canUse: () => true,
      use: (target?: string) =>
        battle.performAction(self.key, name, move.kind, () => {
          if (move.shape) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ hit: 0, ...move.shape, ...(target && { target }) }] })
        }),
    }])),
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const levelView = (eidolon: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1112', 0)!
  const levels = maxLevels(table, eidolon)
  change(levels)
  return new LevelView(table, levels, eidolon)
}

interface Options {
  eidolon?: number
  techniques?: boolean
  levels?: LevelView
  allyId?: string
  overrides?: Partial<BattleSetup>
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const requests: DamageRequest[] = []
  const tz: MemberSetup = {
    key: 'tz',
    kit: Topaz,
    eidolon,
    affinitiveEidolon: false,
    ...(options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100, energyRegen: 0 },
    kernel: { unit: { characterId: '1112', lightConeId: '23016', eidolon, superimposition: 1 }, build: noBuild },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit(options.allyId ?? '1308'),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [tz, ally],
    policy: [{ unit: 'tz', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...options.overrides,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: options.techniques ?? false })

  const actions: EngineEvents['actionUsed'][] = []
  const attacks: EngineEvents['attackResolved'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))

  const me = battle.member('tz').instance
  const read = (name: string) => me.quantities![name]!() as number
  const use = (name: string, target?: string) => me.actions[name]!.use(target)
  const act = (name: string, target?: string) => battle.member('ally').instance.actions[name]!.use(target)
  const ult = () => {
    battle.party.setEnergy('tz', 130)
    use('ultimate')
  }
  const energy = () => battle.party.get('tz').energy
  let serial = 0
  /** One turn of Numby's, as the timeline runs it: the handler, then turnEnd. */
  const numbyTurn = () => {
    serial += 1
    const turn: TurnInfo = { unit: 'tz.numby', serial, index: serial, at: 0, cycle: 1 }
    const summon = (battle as unknown as { summonMap: Map<string, { takeTurn: (t: TurnInfo) => void }> }).summonMap.get('tz.numby')!
    summon.takeTurn(turn)
    battle.timeline.bus.emit('turnEnd', turn)
  }
  const numbyAv = () => battle.timeline.gauge('tz.numby')
  const [left, mid, right] = battle.enemies.ids as [string, string, string]
  const debt = (enemy: string) => battle.timeline.modifiers.has(enemy, `${PROOF_OF_DEBT}:tz`)
  return { battle, requests, actions, attacks, me, read, use, act, ult, energy, numbyTurn, numbyAv, left, mid, right, debt }
}

const damage = (list: EngineEvents['actionUsed'][]) => list.reduce((n, a) => n + a.damage, 0)
/** Numby's gauge is 10,000 long, so a 50% advance takes 5,000 off it. */
const HALF = 5000

describe('Topaz: declaration', () => {
  it('is Hunt, Fire, 130 energy', () => {
    expect([Topaz.path, Topaz.element, Topaz.maxEnergy, Topaz.abilityVersions]).toEqual(['Hunt', 'Fire', 130, [0]])
  })

  it('takes its multiples by eidolon (E3: skill and basic; E5: ult and talent)', () => {
    expect(topazScalings(0)).toEqual({ basic: 1, skill: 1.5, debtVuln: 0.5, windfall: 1.5, windfallCd: 0.25, numby: 1.5 })
    expect(topazScalings(3)).toEqual({ basic: 1.1, skill: 1.65, debtVuln: 0.55, windfall: 1.5, windfallCd: 0.25, numby: 1.5 })
    expect(topazScalings(5)).toEqual({ basic: 1.1, skill: 1.65, debtVuln: 0.55, windfall: 1.65, windfallCd: 0.275, numby: 1.65 })
  })
})

describe('Topaz: Basic ATK, Skill and Proof of Debt', () => {
  it('Basic ATK: 100%, +20 energy, +1 SP, 30 toughness', () => {
    const t = setup({ overrides: { start: { energy: 0, skillPoints: 2, techniques: false } } })
    const before = t.battle.enemies.toughness(t.mid)
    t.use('basic')
    expect(damage(t.actions)).toBeCloseTo(1000, 9)
    expect([t.energy(), t.battle.skillPoints]).toEqual([20, 3])
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(30, 9)
  })

  it('Proof of Debt starts on the primary target, and the Skill moves it (one at a time)', () => {
    const t = setup()
    expect([t.debt(t.left), t.debt(t.mid), t.debt(t.right)]).toEqual([false, true, false])
    expect(t.battle.timeline.modifiers.get(t.mid, `${PROOF_OF_DEBT}:tz`)!.debuff).toBe(true)
    t.use('skill', t.left)
    expect([t.debt(t.left), t.debt(t.mid)]).toEqual([true, false])
    expect(t.actions[0]!.debuffed).toEqual([t.left])
  })

  it('Skill: 150% in 7 equal hits, 60 toughness, 1 SP, +30 energy', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.mid)
    t.use('skill')
    expect(damage(t.actions)).toBeCloseTo(1500, 6)
    expect(t.attacks[0]!.parts).toHaveLength(7)
    expect([t.battle.skillPoints, t.energy()]).toEqual([2, 30])
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(60, 9)
  })

  it('the teammate state tells which enemy has Proof of Debt', () => {
    const t = setup()
    const mate = t.battle.member('ally')
    expect(t.me.teammateState(mate, t.mid).characterConditionals).toEqual({ enemyProofOfDebtDebuff: true, e1DebtorStacks: 0 })
    expect(t.me.teammateState(mate, t.left).characterConditionals?.enemyProofOfDebtDebuff).toBe(false)
  })
})

describe('Topaz: Numby', () => {
  it('is a summon at 80 SPD; its turn is a 150% Follow-Up on the Proof of Debt target, not marked as a summon', () => {
    const t = setup()
    expect(t.battle.timeline.spd('tz.numby')).toBe(NUMBY_SPD)
    t.use('skill', t.left)
    t.actions.length = 0
    const before = t.battle.enemies.toughness(t.left)
    t.numbyTurn()
    expect(t.actions.map((a) => [a.actor, a.action, a.kind, a.summon])).toEqual([['tz', 'numby', 'followUp', undefined]])
    expect(t.actions[0]!.enemiesHit).toEqual([t.left])
    expect(damage(t.actions)).toBeCloseTo(1500, 6)
    expect(before - t.battle.enemies.toughness(t.left)).toBeCloseTo(60, 9)
    expect(t.energy()).toBe(30)
  })

  it('runs in a whole battle: Numby acts by its own SPD', () => {
    const t = setup({ overrides: { cycles: 1 } })
    t.battle.run()
    const numby = t.actions.filter((a) => a.action === 'numby')
    // 80 SPD acts at 125 AV, and Topaz's Basic ATK (a Follow-Up) at 100 AV advances it by 50%.
    expect(numby.length).toBeGreaterThanOrEqual(1)
    expect(numby[0]!.at).toBeLessThan(125)
  })

  it('advances 50% for an ally Follow-Up on the debtor, not for other enemies or a Basic ATK', () => {
    const t = setup()
    const start = t.numbyAv()
    t.act('basic')
    t.act('ult')
    t.act('fua', t.left)
    t.act('buff')
    t.act('zone')
    expect(t.numbyAv()).toBe(start)
    t.act('fua')
    expect(t.numbyAv()).toBeCloseTo(start - HALF, 6)
  })

  it('a random-target Follow-Up advances by its chance of hitting', () => {
    const t = setup()
    const start = t.numbyAv()
    t.act('bounce')
    expect(t.numbyAv()).toBeCloseTo(start - HALF / 3, 6)
  })

  it('her own Basic ATK and Skill are Follow-Ups: 50%; a locked Overdraft takes the Basic ATK out', () => {
    const t = setup()
    const start = t.numbyAv()
    t.use('basic')
    expect(t.numbyAv()).toBeCloseTo(start - HALF, 6)
    const locked = setup({ levels: levelView(0, (l) => { l.majorTraces = [false, true, true] }) })
    const from = locked.numbyAv()
    locked.use('basic')
    expect(locked.numbyAv()).toBe(from)
    locked.use('skill')
    expect(locked.numbyAv()).toBeCloseTo(from - HALF, 6)
  })

  it('an Ultimate of Feixiao counts as a Follow-Up', () => {
    const t = setup()
    t.battle.countAsFollowUp(({ actor, kind }) => actor === 'ally' && kind === 'ultimate')
    const start = t.numbyAv()
    t.act('ult')
    expect(t.numbyAv()).toBeCloseTo(start - HALF, 6)
  })

  it("a summon's Follow-Up advances it too", () => {
    const t = setup()
    onSummonTurn(t.battle, 'ally', () => {
      const start = t.numbyAv()
      t.act('fua')
      expect(t.numbyAv()).toBeCloseTo(start - HALF, 6)
    })
  })

  it('never advances during its own turn', () => {
    const t = setup()
    t.battle.timeline.bus.on('actionUsed', (a) => void (a.action === 'numby' && t.act('fua')), { priority: -1 })
    const start = t.numbyAv()
    t.numbyTurn()
    expect(t.actions.map((a) => a.action)).toEqual(['numby', 'fua'])
    expect(t.numbyAv()).toBe(start)
    t.act('fua')
    expect(t.numbyAv()).toBeCloseTo(start - HALF, 6)
  })
})

describe('Topaz: Windfall Bonanza', () => {
  it('Ultimate: 130 energy, +5, two attacks', () => {
    const t = setup()
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    t.ult()
    expect([t.energy(), t.read('windfall_attacks')]).toEqual([5, 2])
  })

  it('Numby hits for 150% + 150% in 8 hits, +10 energy, and it ends after 2 attacks', () => {
    const t = setup()
    t.ult()
    t.actions.length = 0
    t.numbyTurn()
    expect(damage(t.actions)).toBeCloseTo(3000, 6)
    expect(t.attacks.at(-1)!.parts.map((p) => (p as { scaling: number }).scaling)).toEqual([
      ...Array<number>(7).fill(0).map(() => expect.closeTo(0.3, 9) as number),
      expect.closeTo(0.9, 9),
    ])
    expect([t.energy(), t.read('windfall_attacks')]).toEqual([15, 1])
    t.use('skill')
    expect(damage(t.actions.slice(1))).toBeCloseTo(3000, 6)
    // +30 Skill, +10 Stonks Market.
    expect([t.energy(), t.read('windfall_attacks')]).toEqual([55, 0])
    t.actions.length = 0
    t.numbyTurn()
    expect(damage(t.actions)).toBeCloseTo(1500, 6)
  })

  it('the attack is asked for in the enhanced state, not after', () => {
    const t = setup()
    t.ult()
    expect(t.me.attackerState(t.mid).characterConditionals?.numbyEnhancedState).toBe(true)
    t.numbyTurn()
    t.numbyTurn()
    expect(t.me.attackerState(t.mid).characterConditionals?.numbyEnhancedState).toBe(false)
  })

  it('advances 50% for an ally Basic ATK, Skill or Ultimate on the debtor, and 100% for one that is also a Follow-Up', () => {
    for (const move of ['basic', 'skill', 'ult']) {
      const t = setup()
      t.ult()
      const start = t.numbyAv()
      t.act(move)
      expect(t.numbyAv()).toBeCloseTo(start - HALF, 6)
    }
    const t = setup()
    t.ult()
    const start = t.numbyAv()
    t.use('basic')
    expect(Math.max(0, t.numbyAv())).toBeCloseTo(Math.max(0, start - 2 * HALF), 6)
  })

  it('her last Windfall attack by Skill still gives both advances', () => {
    const t = setup({ overrides: { cycles: 1 } })
    t.ult()
    t.numbyTurn()
    // Numby far from acting, so the whole advance shows.
    t.battle.timeline.delay('tz.numby', 1)
    const start = t.numbyAv()
    t.use('skill')
    expect(t.read('windfall_attacks')).toBe(0)
    expect(start - t.numbyAv()).toBeCloseTo(2 * HALF, 6)
  })

  it('a fight with a locked Stonks Market gives no energy for Windfall attacks', () => {
    const t = setup({ levels: levelView(0, (l) => { l.majorTraces = [true, true, false] }) })
    t.ult()
    t.numbyTurn()
    expect(t.energy()).toBe(5)
  })
})

describe('Topaz: eidolons, technique, levels', () => {
  it('E1: Debtor stacks come before the attack, max 2, once per attack, and end with the Proof of Debt', () => {
    const t = setup({ eidolon: 1 })
    t.act('fua')
    expect(t.read('debtor_stacks')).toBe(1)
    t.act('basic')
    expect(t.read('debtor_stacks')).toBe(1)
    t.act('fua', t.left)
    expect(t.read('debtor_stacks')).toBe(1)
    t.use('basic')
    t.act('fua')
    expect(t.read('debtor_stacks')).toBe(2)
    t.use('skill', t.left)
    expect(t.read('debtor_stacks')).toBe(1)
    expect(setup().me.teammateState).toBeDefined()
    const none = setup()
    none.act('fua')
    expect(none.read('debtor_stacks')).toBe(0)
  })

  it('E1: an ally Follow-Up is priced with the stack it adds', () => {
    const t = setup({ eidolon: 1 })
    t.act('fua')
    const asked = t.requests.filter((r) => r.attacker.characterId === '1308').at(-1)!
    expect(asked.teammates[0]!.characterConditionals?.e1DebtorStacks).toBe(1)
    expect(t.me.teammateState(t.battle.member('ally'), t.mid).characterConditionals?.e1DebtorStacks).toBe(1)
  })

  it("E2: +5 energy after Numby's own attack, not after the Skill", () => {
    const t = setup({ eidolon: 2 })
    t.use('skill')
    expect(t.energy()).toBe(30)
    t.numbyTurn()
    expect(t.energy()).toBe(35)
  })

  it("E4: Numby's turn advances Topaz 20%", () => {
    const t = setup({ eidolon: 4 })
    const start = t.battle.timeline.gauge('tz')
    t.numbyTurn()
    expect(start - t.battle.timeline.gauge('tz')).toBeCloseTo(2000, 6)
  })

  it('E6: three Windfall attacks', () => {
    const t = setup({ eidolon: 6 })
    t.ult()
    expect(t.read('windfall_attacks')).toBe(3)
  })

  it("technique: +60 energy after Numby's first attack only", () => {
    const t = setup({ techniques: true })
    expect(t.energy()).toBe(0)
    t.numbyTurn()
    expect(t.energy()).toBe(60)
    t.numbyTurn()
    expect(t.energy()).toBe(60)
  })

  it('lower levels lower the multiples and inject the Proof of Debt and CRIT DMG differences', () => {
    const t = setup({ levels: levelView(0, (l) => { l.abilities.skill = 6; l.abilities.ult = 6; l.abilities.talent = 6 }) })
    t.ult()
    t.actions.length = 0
    t.use('skill')
    // 112.5% + 112.5%.
    expect(damage(t.actions)).toBeCloseTo(2250, 6)
    const state = t.me.attackerState(t.mid).injectedBuffs!
    expect(state.map((b) => [b.stat, b.abilityKind ?? b.damageType, Math.round(b.value * 10000)])).toEqual([
      ['VULNERABILITY', 'FUA', -1250],
      ['CRIT_DMG', 'SKILL', -625],
      ['CRIT_DMG', 'FUA', -625],
    ])
    expect(t.me.teammateState(t.battle.member('ally'), t.mid).injectedBuffs).toHaveLength(1)
    expect(t.me.teammateState(t.battle.member('ally'), t.left).injectedBuffs).toEqual([])
  })

  it('a locked Financial Turmoil takes the 15% away only against Fire Weakness', () => {
    const change = (l: MemberLevels) => { l.majorTraces = [true, false, true] }
    const weak = setup({ levels: levelView(0, change) })
    expect(weak.me.attackerState(weak.mid).injectedBuffs!.map((b) => b.value)).toEqual([-0.15])
    const not = setup({ levels: levelView(0, change), overrides: { weaknesses: ['Ice'] } })
    expect(not.me.attackerState(not.mid).injectedBuffs).toEqual([])
  })

  it('does not target allies', () => {
    expect(() => setup().use('skill', 'ally')).toThrow(/not an enemy/)
  })
})

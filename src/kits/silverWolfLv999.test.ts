import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import { drawLootBox, SilverWolfLv999, silverWolfLv999Scalings } from './silverWolfLv999'
import type { DrawState } from './silverWolfLv999'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% for every hit, whatever the state. */
function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const h = { damage: 1000, scaling: 1 }
      return fakeResult({ BASIC: [h, h], SKILL: [h, h], ULT: [h], UNIQUE: [h], ELATION_SKILL: [h], BREAK: [{ damage: 0 }] })
    },
  }
}

/** A teammate that spends, gains or does nothing, as the test says. */
const allyKit: Kit = {
  characterId: '1308',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
      spend: { kind: 'skill', canUse: () => true, use: (n) => battle.performAction(self.key, 'spend', 'skill', () => battle.spendSkillPoints(Number(n ?? 1))) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options {
  eidolon?: number
  enemyCount?: number
  skillPoints?: number
  change?: (levels: MemberLevels) => void
}

interface Dealt {
  ability: string
  damage: number
  enemy: string
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const requests: DamageRequest[] = []
  let levels: LevelView | undefined
  if (options.change) {
    const table = loadLevelTable('1506', 0)!
    const mine = maxLevels(table, eidolon)
    options.change(mine)
    levels = new LevelView(table, mine, eidolon)
  }
  const sw: MemberSetup = {
    key: 'sw',
    kit: SilverWolfLv999,
    eidolon,
    affinitiveEidolon: false,
    ...(levels && { levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1506', lightConeId: '23057', eidolon, superimposition: 1 }, build: noBuild },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [sw, ally],
    policy: [{ unit: 'sw', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemyCount ?? 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: options.skillPoints ?? 3, techniques: false },
    kernel: makeKernel(requests),
  })
  const dealt: Dealt[] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push({ ability: e.ability, damage: e.damage, enemy: e.enemy }))
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))
  battle.elation.start()
  const me = battle.member('sw').instance
  const use = (name: string, target?: string) => me.actions[name]!.use(target)
  const q = (name: string) => me.quantities![name]!() as number
  const mmr = () => q('hidden_mmr')
  const spend = (n = 1) => battle.member('ally').instance.actions.spend!.use(String(n))
  const punchline = (n: number) => battle.elation.gainPunchline(n, 'ally')
  /** Puts her MMR at `value` (from the Punchline the team gains) without anything else. */
  const fill = (value: number) => punchline(value - mmr())
  const total = (ability?: string) => dealt.filter((d) => ability === undefined || d.ability === ability).reduce((a, d) => a + d.damage, 0)
  const clear = () => {
    dealt.length = 0
    actions.length = 0
  }
  const boxes = () => actions.filter((a) => a.action === 'top_loot_box').length
  const state = () => me.attackerState(battle.enemies.ids[0]!).characterConditionals as Record<string, number | boolean>
  const elationSkill = (punchlines: number) => battle.elation.useElationSkill('sw', punchlines)
  const dropBanger = () => {
    for (const modifier of [...battle.timeline.modifiers.on('sw')]) {
      if (modifier.id.startsWith('elation.certified_banger')) battle.timeline.modifiers.remove('sw', modifier.id)
    }
  }
  /** Godmode, entered with `held` MMR. */
  const godmode = (held = 60) => {
    fill(held)
    use('ultimate')
  }
  return { battle, me, use, q, mmr, spend, punchline, fill, total, dealt, actions, clear, boxes, state, elationSkill, dropBanger, godmode, requests }
}

const close = (value: number) => expect.closeTo(value, 6)

describe('Hidden MMR', () => {
  it('gains as much as the Punchline the team gains, the start of battle included', () => {
    const t = setup()
    expect(t.mmr()).toBe(1)
    t.punchline(7)
    expect(t.mmr()).toBe(8)
  })

  it('stops at 300', () => {
    const t = setup()
    t.punchline(1000)
    expect(t.mmr()).toBe(300)
  })

  it('does not gain from Punchline that is lost', () => {
    const t = setup()
    t.punchline(10)
    t.battle.elation.losePunchline(5)
    expect(t.mmr()).toBe(11)
  })

  it('reaches 360 at ascension level 1 and 999 at level 2, and is cut back when it ends', () => {
    const t = setup()
    t.battle.elation.setAscension('aha', { level: 1, refund: 0 })
    t.punchline(1000)
    expect(t.mmr()).toBe(360)
    t.battle.elation.setAscension('aha', { level: 2, refund: 0 })
    t.punchline(1000)
    expect(t.mmr()).toBe(999)
    t.battle.elation.setAscension('aha', undefined)
    expect(t.mmr()).toBe(300)
  })

  it('gains 20% of the Certified Banger she gains while ascended, and nothing from it otherwise', () => {
    const t = setup()
    t.battle.elation.gainCertifiedBanger('sw', 50)
    expect(t.mmr()).toBe(1)
    t.battle.elation.setAscension('aha', { level: 1, refund: 0 })
    t.battle.elation.gainCertifiedBanger('sw', 50)
    expect(t.mmr()).toBe(11)
  })

  it('goes to Fribbels scaled by the talent level', () => {
    const full = setup()
    full.fill(100)
    expect(full.state().hiddenMmr).toBe(100)
    const low = setup({ change: (l) => (l.abilities.talent = 1) })
    low.fill(100)
    expect(low.state().hiddenMmr as number).toBeLessThan(100)
  })

  it('takes 3 from the technique', () => {
    const t = setup()
    t.me.onBattleStart!({ techniques: false })
    expect(t.mmr()).toBe(1)
    t.me.onBattleStart!({ techniques: true })
    expect(t.mmr()).toBe(4)
  })
})

describe('normal state', () => {
  it('Basic ATK gains 1 SP and adds the 40% Elation hit only with Certified Banger', () => {
    const t = setup({ skillPoints: 2 })
    t.use('basic')
    expect(t.battle.skillPoints).toBe(3)
    expect(t.total('BASIC')).toBeCloseTo(1400, 6)
    t.clear()
    t.dropBanger()
    t.use('basic')
    expect(t.total('BASIC')).toBeCloseTo(1000, 6)
    expect(t.state().certifiedBanger).toBe(false)
  })

  it('Skill spends 1 SP, gains 5 Punchline before its damage, and hits every enemy', () => {
    const t = setup()
    const at: number[] = []
    t.battle.timeline.bus.on('damageDealt', () => at.push(t.mmr()))
    t.use('skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.elation.punchline).toBe(6)
    expect(at[0]).toBe(6)
    expect(t.total('SKILL')).toBeCloseTo(3 * (1600 + 400), 6)
  })

  it('Skill without Certified Banger has no Elation part', () => {
    const t = setup()
    t.dropBanger()
    t.use('skill')
    expect(t.total('SKILL')).toBeCloseTo(3 * 1600, 6)
  })

  it('uses the E3 and E5 multiples', () => {
    expect(silverWolfLv999Scalings(0)).toEqual({ basic: 1, bounces: 2.4, final: 1, skill: 1.6, box: 0.9, talent: 0.4, demo: 0.9 })
    expect(silverWolfLv999Scalings(3)).toEqual({ basic: 1.1, bounces: 2.64, final: 1.1, skill: 1.76, box: 0.9, talent: 0.4, demo: 0.945 })
    expect(silverWolfLv999Scalings(5)).toEqual({ basic: 1.1, bounces: 2.64, final: 1.1, skill: 1.76, box: 0.99, talent: 0.44, demo: 0.99 })
    const t = setup({ eidolon: 5 })
    t.use('skill')
    expect(t.total('SKILL')).toBeCloseTo(3 * (1760 + 440), 6)
  })

  it('Elation Skill deals nothing and gains 15 MMR, plus 20 at 20 and again at 40 Punchline', () => {
    for (const [points, gained] of [[19, 15], [20, 35], [39, 35], [40, 55]] as const) {
      const t = setup()
      t.elationSkill(points)
      expect(t.mmr() - 1).toBe(gained)
      expect(t.total()).toBe(0)
    }
  })

  it('has no Punchline bonus with the major trace locked', () => {
    const t = setup({ change: (l) => (l.majorTraces[1] = false) })
    t.elationSkill(40)
    expect(t.mmr()).toBe(16)
  })

  it('turns the SPD trace off when it is locked', () => {
    expect(setup().state().spdToElation).toBe(true)
    expect(setup({ change: (l) => (l.majorTraces[0] = false) }).state().spdToElation).toBe(false)
  })
})

describe('Ultimate', () => {
  it('needs 60 MMR', () => {
    const t = setup()
    t.fill(59)
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    t.fill(60)
    expect(t.me.actions.ultimate!.canUse()).toBe(true)
  })

  it('takes 60, keeps the rest, gains 20 and enters Godmode with 3 Enhanced Basic ATKs', () => {
    const t = setup()
    t.godmode(200)
    expect(t.mmr()).toBe(160)
    expect(t.q('godmode')).toBe(true)
    expect(t.q('enhanced_basics_left')).toBe(3)
    expect(t.state().godmodePlayer).toBe(true)
  })

  it('does not gain the 20 with the major trace locked', () => {
    const t = setup({ change: (l) => (l.majorTraces[2] = false) })
    t.godmode(60)
    expect(t.mmr()).toBe(0)
  })

  it('advances her action', () => {
    const t = setup()
    t.battle.timeline.advance('sw', 0)
    const spy: unknown[] = []
    const advance = t.battle.timeline.advance.bind(t.battle.timeline)
    t.battle.timeline.advance = (unit, fraction) => {
      spy.push([unit, fraction])
      advance(unit, fraction)
    }
    t.godmode()
    expect(spy).toContainEqual(['sw', 1])
  })

  it('leaves no Skill and no second Ultimate', () => {
    const t = setup()
    t.godmode(300)
    expect(t.me.actions.skill!.canUse()).toBe(false)
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    expect(() => t.use('skill')).toThrow(/Godmode/)
  })
})

describe('Enhanced Basic ATK', () => {
  it('deals 240% over its bounces, 100% split at the end and 3 loot boxes, and gains no SP of its own', () => {
    const t = setup()
    t.godmode()
    t.battle.spendSkillPoints(0, 'ally')
    t.clear()
    t.use('basic')
    expect(t.total('BASIC')).toBeCloseTo(2400 + 1000, 6)
    expect(t.total('UNIQUE')).toBeCloseTo(3 * 900, 6)
    expect(t.boxes()).toBe(0)
    expect(t.actions.map((a) => a.action)).toEqual(['enhanced_basic'])
  })

  it('splits the final hit and each box over the enemies', () => {
    const t = setup({ enemyCount: 3 })
    t.godmode()
    t.clear()
    t.use('basic')
    const boxes = t.dealt.filter((d) => d.ability === 'UNIQUE')
    expect(boxes).toHaveLength(9)
    expect(boxes[0]!.damage).toBeCloseTo(300, 6)
    expect(t.dealt.filter((d) => d.ability === 'BASIC' && d.enemy === boxes[0]!.enemy).at(-1)!.damage).toBeCloseTo(1000 / 3, 6)
  })

  it('is Elation DMG with Certified Banger and ATK DMG without', () => {
    const t = setup()
    t.godmode()
    t.requests.length = 0
    t.use('basic')
    const flags = () => t.requests.map((r) => r.attacker.characterConditionals)
    expect(flags().every((f) => f!.godmodePlayer === true)).toBe(true)
    t.dropBanger()
    t.requests.length = 0
    t.use('basic')
    expect(flags().some((f) => f!.godmodePlayer === false && f!.certifiedBanger === false)).toBe(true)
    // The boxes are Elation DMG either way.
    expect(flags().some((f) => f!.godmodePlayer === true)).toBe(true)
  })

  it('is multiplied by 15% per 60 MMR, twice at most, boxes included', () => {
    for (const [held, factor] of [[90, 1], [100, 1.15], [150, 1.15], [160, 1.3], [300, 1.3]] as const) {
      // The Ultimate takes 60 and gives 20; the box's own Punchline (before its damage) must not carry her to the next step.
      const t = setup({ skillPoints: 5 })
      t.godmode(held)
      expect(t.mmr()).toBe(held - 40)
      t.clear()
      t.use('basic')
      const first = t.dealt.find((d) => d.ability === 'BASIC')!.damage
      // 33 bounces over 3 enemies: 11 on each, at 2.4% per bounce.
      expect(first).toBeCloseTo(11 * 24 * factor, 6)
      expect(t.dealt.find((d) => d.ability === 'UNIQUE')!.damage).toBeCloseTo((900 / 3) * factor, 6)
    }
  })

  it('counts 3 uses, then leaves Godmode and clears the MMR', () => {
    const t = setup()
    t.godmode(200)
    t.use('basic')
    t.use('basic')
    expect(t.q('godmode')).toBe(true)
    expect(t.q('enhanced_basics_left')).toBe(1)
    t.use('basic')
    expect(t.q('godmode')).toBe(false)
    expect(t.mmr()).toBe(0)
    expect(t.me.actions.skill!.canUse()).toBe(true)
  })

  it('keeps 20% of the MMR on leaving at E1', () => {
    const unchanged = setup({ eidolon: 1 })
    unchanged.godmode(100)
    let held = 0
    unchanged.use('basic')
    unchanged.use('basic')
    unchanged.battle.timeline.bus.on('damageDealt', () => (held = unchanged.mmr()))
    unchanged.use('basic')
    // The last box is the last thing to gain MMR; the final hit leaves it there.
    expect(unchanged.mmr()).toBeCloseTo(held * 0.2, 6)
  })
})

describe('Top Loot Box', () => {
  it('comes from each SP an ally consumes, at 100% then a fifth as likely after each box', () => {
    const t = setup({ skillPoints: 5 })
    t.godmode()
    t.clear()
    t.spend(1)
    expect(t.boxes()).toBe(1)
    expect(t.total('UNIQUE')).toBeCloseTo(900, 6)
    t.clear()
    t.spend(1)
    expect(t.total('UNIQUE')).toBeCloseTo(900 * 0.2, 6)
    t.clear()
    t.spend(1)
    expect(t.total('UNIQUE')).toBeCloseTo(900 * (0.8 * 0.2 + 0.2 * 0.04), 6)
  })

  it('counts each SP of a larger spend, and a fraction of one', () => {
    const t = setup({ skillPoints: 5 })
    t.godmode()
    t.clear()
    t.spend(2)
    expect(t.total('UNIQUE')).toBeCloseTo(900 * 1.2, 6)
    const half = setup({ skillPoints: 5 })
    half.godmode()
    half.clear()
    half.spend(0.5)
    expect(half.total('UNIQUE')).toBeCloseTo(450, 6)
  })

  it('comes after the action that consumed the SP, not inside it', () => {
    const t = setup()
    t.godmode()
    t.clear()
    let inside: number | undefined
    t.battle.performAction('ally', 'spend', 'skill', () => {
      t.battle.spendSkillPoints(1)
      inside = t.total('UNIQUE')
    })
    expect(inside).toBe(0)
    expect(t.total('UNIQUE')).toBeCloseTo(900, 6)
    expect(t.actions.find((a) => a.action === 'top_loot_box')!.kind).toBe('trigger')
  })

  it('needs Godmode, Certified Banger and SP consumed', () => {
    const normal = setup()
    normal.spend(1)
    expect(normal.boxes()).toBe(0)
    const noBanger = setup()
    noBanger.godmode()
    noBanger.dropBanger()
    noBanger.spend(1)
    expect(noBanger.boxes()).toBe(0)
    const gain = setup()
    gain.godmode()
    gain.clear()
    gain.battle.performAction('ally', 'gain', 'basic', () => gain.battle.gainSkillPoints(1))
    expect(gain.boxes()).toBe(0)
  })

  it('goes back to 100% on the Enhanced Elation Skill and on entering again', () => {
    const t = setup({ skillPoints: 5 })
    t.godmode()
    t.spend(1)
    t.elationSkill(1)
    t.clear()
    t.spend(1)
    expect(t.total('UNIQUE')).toBeCloseTo(900, 6)
    for (let i = 0; i < 3; i++) t.use('basic')
    t.godmode(100)
    t.clear()
    t.spend(1)
    expect(t.total('UNIQUE')).toBeCloseTo(900, 6)
  })

  it('has Sword True DMG of 20% of the box on the highest-HP enemy, Kaboom SP and Funky Punchline, each by its chance', () => {
    // SP 3 after the spend and MMR below 60: only Funky's weight is special, 1 : 1 : 10.
    const t = setup({ skillPoints: 4 })
    t.godmode()
    t.clear()
    const points = t.battle.elation.punchline
    t.spend(1)
    expect(t.battle.elation.punchline - points).toBeCloseTo((10 / 12) * 3, 6)
    expect(t.battle.skillPoints).toBeCloseTo(3 + (1 / 12) * 2, 6)
    expect(t.total('big_flipping_sword')).toBeCloseTo((1 / 12) * 0.2 * 900, 6)
  })

  it('gives each effect only by the chance that the box happens', () => {
    const t = setup({ skillPoints: 4 })
    t.godmode()
    t.clear()
    const points = t.battle.elation.punchline
    t.spend(0.5)
    expect(t.battle.elation.punchline - points).toBeCloseTo(0.5 * (10 / 12) * 3, 6)
    expect(t.battle.skillPoints).toBeCloseTo(3.5 + 0.5 * (1 / 12) * Math.min(2, 1.5), 6)
  })

  it('gets only the room left under the SP limit from Kaboom', () => {
    // Half an SP spent at the limit of 5 leaves 0.5 of room. Weights 1 : 0.1 : 10 (SP 4.5, MMR below 60).
    const t = setup({ skillPoints: 5 })
    t.godmode()
    t.clear()
    t.spend(0.5)
    expect(t.battle.skillPoints).toBeCloseTo(4.5 + 0.5 * (0.1 / 11.1) * 0.5, 6)
  })

  it('weighs the effects by SP and MMR', () => {
    const fresh = [{ weights: [1, 1, 1] as [number, number, number], p: 1 }]
    const chances = (sp: number, mmr: number) => drawLootBox(fresh, { sp, maxSp: 5, mmr, maxMmr: 300 }).chances
    const of = (k: number, f: number) => [1 / (1 + k + f), k / (1 + k + f), f / (1 + k + f)].map(close)
    expect(chances(3, 100)).toEqual(of(1, 1))
    expect(chances(1, 100)).toEqual(of(10, 1))
    expect(chances(5, 100)).toEqual(of(0.001, 1))
    expect(chances(4, 100)).toEqual(of(0.1, 1))
    expect(chances(3, 59)).toEqual(of(1, 10))
    expect(chances(3, 300)).toEqual(of(1, 0.001))
    expect(chances(3, 120)).toEqual(of(1, 0.1))
  })

  it('makes the drawn effect a hundred times less likely next and resets the others', () => {
    const now = { sp: 3, maxSp: 5, mmr: 100, maxMmr: 300 }
    const first = drawLootBox([{ weights: [1, 1, 1], p: 1 }], now)
    expect(first.memory.map((s) => s.weights)).toEqual([[0.01, 1, 1], [1, 0.01, 1], [1, 1, 0.01]])
    for (const state of first.memory) expect(state.p).toBeCloseTo(1 / 3, 6)
    const after: DrawState[] = [{ weights: [0.01, 1, 1], p: 1 }]
    expect(drawLootBox(after, now).chances[0]).toBeCloseTo(0.01 / 2.01, 6)
  })

  it('moves the memory only by the chance that the box happens', () => {
    const half = drawLootBox([{ weights: [1, 1, 1], p: 1 }], { sp: 3, maxSp: 5, mmr: 100, maxMmr: 300 }, 0.5)
    expect(half.memory.find((s) => s.weights.every((w) => w === 1))!.p).toBeCloseTo(0.5, 6)
    expect(half.memory.reduce((a, s) => a + s.p, 0)).toBeCloseTo(1, 6)
  })

  it('is left out once she has left Godmode', () => {
    const t = setup({ skillPoints: 5 })
    t.godmode()
    t.use('basic')
    t.use('basic')
    t.use('basic')
    t.clear()
    t.spend(1)
    expect(t.boxes()).toBe(0)
  })
})

describe('Enhanced Elation Skill', () => {
  it('deals 6 bounces of 90% and gains the B2 MMR but not the 15', () => {
    const t = setup()
    t.godmode()
    t.clear()
    const before = t.mmr()
    t.elationSkill(40)
    expect(t.total('ELATION_SKILL')).toBeCloseTo(6 * 900, 6)
    expect(t.mmr() - before).toBe(40)
    expect(t.requests.at(-1)!.attacker.characterConditionals!.punchlineStacks).toBe(40)
  })
})

describe('eidolons', () => {
  it('E1: Vulnerability only in Godmode, for her and for allies', () => {
    const t = setup({ eidolon: 1 })
    const mate = () => t.me.teammateState(t.battle.member('ally'), t.battle.enemies.ids[0]!).characterConditionals
    expect(t.state().e1Vulnerability).toBe(false)
    expect(mate()).toEqual({ e1Vulnerability: false, e6ResPen: true })
    t.godmode()
    expect(t.state().e1Vulnerability).toBe(true)
    expect(mate()).toEqual({ e1Vulnerability: true, e6ResPen: true })
  })

  it('E2: the MMR held on entering counts, and every 120 is an extra turn and 1 more use', () => {
    const turns: string[] = []
    const t = setup({ eidolon: 2 })
    const grant = t.battle.grantExtraTurn.bind(t.battle)
    t.battle.grantExtraTurn = (unit) => {
      turns.push(unit)
      grant(unit)
    }
    t.godmode(159)
    expect(turns).toEqual([])
    expect(t.q('enhanced_basics_left')).toBe(3)
    t.punchline(1)
    expect(turns).toEqual(['sw'])
    expect(t.q('enhanced_basics_left')).toBe(4)
    t.punchline(119)
    expect(turns).toEqual(['sw'])
    t.punchline(1)
    expect(turns).toEqual(['sw', 'sw'])
  })

  it('E2: MMR over the cap does not count, and below E2 there is no extra turn', () => {
    const t = setup({ eidolon: 2 })
    t.godmode(300)
    expect(t.q('enhanced_basics_left')).toBe(5)
    t.punchline(40)
    expect(t.mmr()).toBe(300)
    t.punchline(500)
    expect(t.q('enhanced_basics_left')).toBe(5)
    const e1 = setup({ eidolon: 1 })
    e1.godmode(100)
    e1.punchline(200)
    expect(e1.q('enhanced_basics_left')).toBe(3)
  })

  it('E2: extends her timed buffs by 1 turn on entering, and nothing else', () => {
    for (const [eidolon, extra] of [[1, 0], [2, 1]] as const) {
      const t = setup({ eidolon })
      const banger = () => t.battle.timeline.modifiers.on('sw').find((m) => m.id.startsWith('elation.certified_banger'))!.turnsLeft!
      t.battle.timeline.modifiers.apply({ id: 'debuff', target: 'sw', source: 'ally', debuff: true, duration: { turns: 2, tick: 'turnEnd', clock: 'sw' } })
      t.battle.timeline.modifiers.apply({ id: 'other_clock', target: 'sw', source: 'ally', duration: { turns: 2, tick: 'turnEnd', clock: 'ally' } })
      const before = banger()
      t.godmode()
      expect(banger()).toBe(before + extra)
      expect(t.battle.timeline.modifiers.get('sw', 'debuff')!.turnsLeft).toBe(2)
      expect(t.battle.timeline.modifiers.get('sw', 'other_clock')!.turnsLeft).toBe(2)
    }
  })

  it('E6: merrymake inside the Enhanced Basic ATK only, and no weakness needed for toughness', () => {
    const t = setup({ eidolon: 6 })
    const merry = (r: DamageRequest) => (r.injectedBuffs ?? []).some((b) => b.stat === 'MERRYMAKE' && b.value === 0.5)
    t.use('basic')
    expect(t.requests.some(merry)).toBe(false)
    t.godmode()
    t.requests.length = 0
    t.use('basic')
    expect(t.requests.every(merry)).toBe(true)
    t.requests.length = 0
    t.spend(1)
    t.elationSkill(1)
    expect(t.requests.some(merry)).toBe(false)
    expect(t.requests.every((r) => r.attacker.characterConditionals!.e6Merrymake === false)).toBe(true)
    const low = setup({ eidolon: 5 })
    low.godmode()
    low.use('basic')
    expect(low.requests.some(merry)).toBe(false)
  })
})

describe('being downed', () => {
  it('ends Godmode, and no MMR is gained while down', () => {
    const t = setup()
    t.godmode(200)
    Object.assign(t.battle.party.get('sw'), { downed: true })
    t.battle.timeline.bus.emit('unitDowned', { unit: 'sw' } as EngineEvents['unitDowned'])
    expect(t.q('godmode')).toBe(false)
    expect(t.mmr()).toBe(0)
    t.punchline(10)
    expect(t.mmr()).toBe(0)
  })
})

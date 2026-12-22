import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { HitPart, MemberSetup } from '../battle/battle'
import type { TurnInfo } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { CombatStats, DamageKernel, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import {
  energyTrueDmg, makeTrailblazerRemembrance, memId, SUPPORT_MODIFIER, TrailblazerRemembrance, TrailblazerRemembranceStelle,
} from './trailblazerRemembrance'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const MEM = memId('tb')
const HP = 4000
const table = loadLevelTable('8007', 0)!

/** An ally that only takes Basic ATKs. */
const idleKit = (characterId: string, maxEnergy: number): Kit => ({
  characterId,
  path: 'Hunt',
  element: 'Ice',
  maxEnergy,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
      follow: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'follow', 'trigger', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

interface Options {
  eidolon?: number
  kit?: Kit
  techniques?: boolean
  levels?: MemberLevels
  /** Mem's CRIT DMG as the fake kernel has it (400% of hers reaches the aura formula). */
  memCd?: number
  ohb?: number
  energy?: number
  start?: boolean
}

/** Members: 'tb' (8007), 'a' (120 Max Energy), 'z' (no energy). The fake kernel adds the CRIT DMG aura to 'tb' the way Fribbels does. */
function setup(options: Options = {}) {
  const e = options.eidolon ?? 0
  const share = e >= 3 ? 0.132 : 0.12
  const flat = e >= 3 ? 0.264 : 0.24
  const memCd = options.memCd ?? 2
  const kernel: DamageKernel = {
    actionDamage(request) {
      let cd = 1.5
      if (request.attacker.characterId === '8007' && request.attacker.characterConditionals?.teamCdBuff) cd += share * memCd + flat
      for (const b of request.injectedBuffs ?? []) if (b.stat === 'CRIT_DMG') cd += b.value
      const stats: CombatStats = { ATK: 1000, DEF: 500, HP, SPD: 100, CR: 0, CD: cd, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: options.ohb ?? 0 }
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: [...hit, ...hit], ULT: hit, MEMO_SKILL: hit }, stats)
    },
  }
  const member = (key: string, kit: Kit, eidolon: number, baseSpd: number, characterId = kit.characterId): MemberSetup => ({
    key,
    kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: HP, def: 500, baseSpd },
    kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  })
  const members = [member('tb', options.kit ?? TrailblazerRemembrance, e, 100, '8007'), member('a', idleKit('a', 120), 0, 90), member('z', idleKit('z', 0), 0, 80)]
  if (options.levels) members[0]!.levels = new LevelView(table, options.levels, e)
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 2,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const attacks: { ability: string, parts: HitPart[] }[] = []
  const actions: { actor: string, action: string, kind: string }[] = []
  battle.timeline.bus.on('attackResolved', (x) => attacks.push({ ability: x.ability, parts: [...x.parts] }))
  battle.timeline.bus.on('actionUsed', (x) => actions.push({ actor: x.actor, action: x.action, kind: x.kind }))
  if (options.start !== false) for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })
  const tb = battle.member('tb').instance
  const t = battle.timeline
  return {
    battle,
    tb,
    t,
    attacks,
    actions,
    q: (name: string) => tb.quantities![name]!(),
    use: (name: 'basic' | 'skill' | 'ultimate') => tb.actions[name]!.use(),
    can: (name: 'basic' | 'skill' | 'ultimate') => tb.actions[name]!.canUse(),
    /** Runs Mem's turn without moving the clock. */
    mem: () => (battle as unknown as { memospriteMap: Map<string, { takeTurn(x: TurnInfo): void }> }).memospriteMap.get(MEM)!.takeTurn({} as TurnInfo),
    spec: () => (battle as unknown as { memospriteMap: Map<string, { maxHp: number, baseSpd: number, baseAggro: number }> }).memospriteMap.get(MEM)!,
    energy: (key = 'tb') => battle.party.get(key).energy,
    regen: (key: string, amount: number) => battle.party.gainEnergy(key, amount),
    ult: () => {
      battle.party.setEnergy('tb', 160)
      tb.actions.ultimate!.use()
    },
    self: () => tb.attackerState(battle.primary),
    team: (key: string) => tb.teammateState(battle.member(key), battle.primary),
    warnings: () => [...(battle as unknown as { kitWarnings: Map<string, { code: string }> }).kitWarnings.values()].map((w) => w.code),
  }
}
type Setup = ReturnType<typeof setup>

const sum = (buffs: InjectedBuff[] | undefined, stat: string, memo = false) =>
  (buffs ?? []).filter((b) => b.stat === stat && (b.damageType === 'MEMO') === memo).reduce((n, b) => n + b.value, 0)

/** Fills Mem's Charge from where it is by ally energy regeneration. */
const fillCharge = (s: Setup) => s.regen('a', (100 - (s.q('charge') as number)) * 10)

describe('the two ids', () => {
  it('are the same kit', () => {
    expect([TrailblazerRemembrance.characterId, TrailblazerRemembranceStelle.characterId]).toEqual(['8007', '8008'])
    for (const k of [TrailblazerRemembrance, TrailblazerRemembranceStelle]) {
      expect([k.path, k.element, k.maxEnergy]).toEqual(['Remembrance', 'Ice', 160])
    }
    const run = (kit: Kit) => {
      const s = setup({ kit, eidolon: 6 })
      s.ult()
      s.use('basic')
      return [s.q('charge'), s.energy(), s.attacks]
    }
    expect(run(TrailblazerRemembranceStelle)).toEqual(run(TrailblazerRemembrance))
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic: 100% to one enemy, 20 energy, 1 Skill Point, toughness 30', () => {
    const s = setup()
    s.use('basic')
    expect(s.attacks).toEqual([{ ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] }])
    expect(s.energy()).toBe(20)
    expect(s.battle.skillPoints).toBe(4)
  })

  it('Skill summons Mem: SPD 130, HP 80% of hers + 640, 50 + 40 Charge, then 3 from her 30 energy', () => {
    const s = setup()
    s.use('skill')
    expect(s.q('mem')).toBe(true)
    expect(s.spec()).toMatchObject({ baseSpd: 130, baseAggro: 4, maxHp: 0.8 * HP + 640 })
    expect(s.q('charge')).toBe(93)
    expect(s.energy()).toBe(30)
    expect(s.battle.skillPoints).toBe(2)
    expect(s.t.gauge(MEM)).toBe(10000)
  })

  it('Skill with Mem out restores 60% of its Max HP with the healing boost and 10% Charge', () => {
    const s = setup({ ohb: 0.1 })
    s.use('skill')
    s.battle.party.consumeHp(MEM, 3000, 'tb')
    const before = s.battle.party.get(MEM).hp
    s.use('skill')
    expect(s.battle.party.get(MEM).hp - before).toBeCloseTo(0.6 * (0.8 * HP + 640) * 1.1, 6)
    expect(s.q('charge')).toBe(100)
  })

  it('Skill needs a Skill Point', () => {
    const s = setup()
    s.battle.spendSkillPoints(3)
    expect(s.can('skill')).toBe(false)
  })
})

describe('Charge', () => {
  it('1% per 10 energy every ally regenerates while Mem is out; the rest carries', () => {
    const s = setup()
    s.regen('a', 50)
    expect(s.q('charge')).toBe(0)
    s.use('skill') // 93: 30 energy, nothing left over
    s.regen('a', 25)
    expect(s.q('charge')).toBe(95)
    s.regen('tb', 4)
    expect(s.q('charge')).toBe(95)
    s.regen('a', 1)
    expect(s.q('charge')).toBe(96)
  })

  it('reaching 100% makes Mem act at once', () => {
    const s = setup()
    s.use('skill')
    s.regen('a', 60) // 99
    expect(s.t.gauge(MEM)).toBe(10000)
    s.regen('a', 10)
    expect(s.q('charge')).toBe(100)
    expect(s.t.gauge(MEM)).toBe(0)
  })

  it('a new summon starts from an empty pool and no second 40%', () => {
    const s = setup()
    s.use('skill')
    s.regen('a', 9)
    s.battle.removeMemosprite(MEM)
    s.use('skill') // 50, then 30 energy
    expect(s.q('charge')).toBe(53)
  })
})

describe('Mem\'s turn', () => {
  it('below 100%: 4 bounces of 36% and 90% to all, +5 Charge (B2), 10 energy', () => {
    const s = setup()
    s.use('skill') // 93
    s.battle.party.setEnergy('tb', 0)
    s.mem()
    expect(s.attacks.at(-1)).toEqual({
      ability: 'MEMO_SKILL',
      parts: [
        { shape: 'bounce', scaling: 0.36, hits: 4, hit: 0, toughness: 15 },
        { shape: 'aoe', scaling: 0.9, hit: 0, toughness: 30 },
      ],
    })
    expect(s.energy()).toBe(10)
    expect(s.q('charge')).toBe(99) // 93 + 5 + 1 from the 10 energy
  })

  it('at 100%: advances the ally fully, empties Charge, 10 energy, gives the Support', () => {
    const s = setup({ kit: makeTrailblazerRemembrance('8007', { supportTarget: 'a' }) })
    s.use('skill')
    fillCharge(s)
    s.battle.party.setEnergy('tb', 0)
    s.mem()
    expect(s.actions.at(-1)).toMatchObject({ actor: MEM, action: 'support' })
    expect(s.t.gauge('a')).toBe(0)
    expect(s.t.gauge('z')).toBeGreaterThan(0)
    expect(s.q('charge')).toBe(1) // emptied, then the 10 energy
    expect(s.energy()).toBe(10)
    expect(s.t.modifiers.has('a', SUPPORT_MODIFIER)).toBe(true)
    expect(s.warnings()).toEqual([])
  })

  it('with no target given it takes the first other member standing and warns; a stranger is an error', () => {
    const s = setup()
    s.use('skill')
    fillCharge(s)
    s.mem()
    expect(s.t.modifiers.has('a', SUPPORT_MODIFIER)).toBe(true)
    expect(s.warnings()).toEqual(['kit-option-default-used'])
    const bad = setup({ kit: makeTrailblazerRemembrance('8007', { supportTarget: 'nobody' }) })
    bad.use('skill')
    fillCharge(bad)
    expect(() => bad.mem()).toThrow('not a member')
  })

  it('the Support lasts 3 of the holder\'s turn ends, not counting the turn it was given in', () => {
    const s = setup({ kit: makeTrailblazerRemembrance('8007', { supportTarget: 'tb' }) })
    s.use('skill')
    fillCharge(s)
    let given = false
    /** Whether she has it in the middle of each later turn of hers. */
    const during: boolean[] = []
    s.t.bus.on('turnStart', ({ unit }) => {
      if (unit === 'tb' && !given) {
        given = true
        s.mem() // given during tb's own turn
      }
    })
    let turns = 0
    for (let i = 0; i < 60 && during.length < 4; i++) {
      s.t.step((turn) => {
        if (turn.unit !== 'tb') return
        if (turns++ > 0) during.push(s.t.modifiers.has('tb', SUPPORT_MODIFIER))
      })
    }
    // Turns 2, 3 and 4 have it; it goes at the end of turn 4 (turn 1 is not counted).
    expect(during).toEqual([true, true, true, false])
  })
})

describe('Ultimate, Epic and the Enhanced Basic ATK', () => {
  it('summons Mem, +40% Charge, +5 energy, 240% to all with toughness 60', () => {
    const s = setup()
    s.battle.party.setEnergy('tb', 159)
    expect(s.can('ultimate')).toBe(false)
    s.ult()
    expect(s.q('mem')).toBe(true)
    expect(s.q('charge')).toBe(100) // 50 + 40 + 40, capped
    expect(s.energy()).toBe(5)
    expect(s.attacks.at(-1)).toEqual({ ability: 'ULT', parts: [{ shape: 'aoe', scaling: 2.4, hit: 0, toughness: 60 }] })
    expect(s.q('epic')).toBe(1)
    s.ult()
    s.ult()
    expect(s.q('epic')).toBe(2)
  })

  it('+40% Charge with Mem already out', () => {
    const s = setup()
    s.use('skill')
    s.battle.removeMemosprite(MEM)
    s.use('skill') // 53
    s.ult()
    expect(s.q('charge')).toBe(93)
  })

  it('Enhanced Basic: a Joint ATK of 120% from both, 1 Epic, 10% Charge, 30 energy, 1 Skill Point', () => {
    const s = setup()
    s.use('skill')
    s.battle.removeMemosprite(MEM)
    s.use('skill') // 53
    s.battle.party.setEnergy('tb', 160)
    s.use('ultimate') // 93, 5 energy (nothing yet for the pool)
    s.battle.removeMemosprite(MEM)
    expect(s.q('enhanced_basic')).toBe(false) // Epic but no Mem
    s.use('skill') // 53
    expect(s.q('enhanced_basic')).toBe(true)
    s.battle.party.setEnergy('tb', 0)
    const points = s.battle.skillPoints
    let during: unknown
    let after: unknown
    s.t.bus.on('damageDealt', () => { during = s.self().characterConditionals!.enhancedBasic })
    s.use('basic')
    after = s.self().characterConditionals!.enhancedBasic
    expect([during, after]).toEqual([true, false])
    expect(s.actions.at(-1)).toMatchObject({ action: 'joint_attack', kind: 'basic' })
    expect(s.attacks.at(-1)).toEqual({
      ability: 'BASIC',
      parts: [
        { shape: 'aoe', scaling: 1.2, hit: 0, toughness: 15 },
        { shape: 'aoe', scaling: 1.2, hit: 1, toughness: 15 },
      ],
    })
    expect(s.battle.skillPoints).toBe(points + 1)
    expect(s.energy()).toBe(30)
    expect(s.q('epic')).toBe(0)
    expect(s.q('charge')).toBe(66) // 53 + 10 + 3 from the energy
    s.use('basic')
    expect(s.attacks.at(-1)!.parts[0]!.shape).toBe('single')
  })
})

describe('Mem leaving and the traces at the start', () => {
  it('Trailblazer advances 25% when Mem leaves, and Charge is gone', () => {
    const s = setup()
    s.use('skill')
    const before = s.t.gauge('tb')
    s.battle.removeMemosprite(MEM)
    expect(before - s.t.gauge('tb')).toBeCloseTo(2500, 6)
    expect([s.q('mem'), s.q('charge')]).toEqual([false, 0])
    s.regen('a', 100)
    expect(s.q('charge')).toBe(0)
  })

  it('she advances 30% at the start (B1); the Technique delays enemies 50%', () => {
    const plain = setup()
    expect(plain.t.gauge('tb')).toBeCloseTo(7000, 6)
    expect(plain.t.gauge(plain.battle.enemies.ids[0]!)).toBeCloseTo(10000, 6)
    const tech = setup({ techniques: true })
    for (const enemy of tech.battle.enemies.ids) expect(tech.t.gauge(enemy)).toBeCloseTo(15000, 6)
  })

  it('without the traces: no advance, no 40%, no 5%, no energy True DMG', () => {
    const levels = { ...maxLevels(table, 0), majorTraces: [false, false, false] }
    const s = setup({ levels, kit: makeTrailblazerRemembrance('8007', { supportTarget: 'a' }) })
    expect(s.t.gauge('tb')).toBeCloseTo(10000, 6)
    s.use('skill')
    expect(s.q('charge')).toBe(53)
    s.mem()
    expect(s.q('charge')).toBe(54)
    fillCharge(s)
    s.mem()
    expect(sum(s.team('a').injectedBuffs, 'TRUE_DMG')).toBe(0)
  })
})

describe('Mem\'s Support', () => {
  const supported = (target: string, eidolon = 0) => {
    const s = setup({ eidolon, kit: makeTrailblazerRemembrance('8007', { supportTarget: target }) })
    s.use('skill')
    fillCharge(s)
    s.mem()
    return s
  }

  it('B3 is 2% per whole 10 Max Energy above 100, up to 20%', () => {
    expect([0, 100, 109, 110, 125, 200, 240].map(energyTrueDmg)).toEqual([0, 0, 0, 0.02, 0.04, 0.2, 0.2])
  })

  it('turns the switches on for the holder alone and injects B3 in whole steps, off its memosprite', () => {
    const s = supported('a')
    const a = s.team('a')
    // Below E1 nothing goes through the switch: 28% + 4% is injected, and taken back off the memosprite.
    expect(a.characterConditionals).toMatchObject({ memsSupport: false, energyTrueDmgValue: false, e1CrBuff: false, e4TrueDmgBoost: false })
    expect(sum(a.injectedBuffs, 'TRUE_DMG')).toBeCloseTo(0.32, 9)
    expect(sum(a.injectedBuffs, 'TRUE_DMG', true)).toBeCloseTo(-0.32, 9)
    expect(s.team('z').characterConditionals).toMatchObject({ memsSupport: false })
    expect(sum(s.team('z').injectedBuffs, 'TRUE_DMG')).toBe(0)
    expect(s.self().characterConditionals).toMatchObject({ memsSupport: false })
  })

  it('on Trailblazer herself: 160 Max Energy, +12%, on her own hits only', () => {
    const s = supported('tb')
    expect(s.self().characterConditionals).toMatchObject({ memsSupport: false })
    const own = s.self().injectedBuffs!.filter((b) => b.stat === 'TRUE_DMG')
    expect(own).toEqual([expect.objectContaining({ value: expect.closeTo(0.4, 9), target: 'self' })])
  })

  it('E1: CRIT Rate switch; the memosprite shares the Support without the B3 share', () => {
    const s = supported('a', 1)
    const a = s.team('a')
    expect(a.characterConditionals).toMatchObject({ memsSupport: true, e1CrBuff: true })
    expect(sum(a.injectedBuffs, 'TRUE_DMG')).toBeCloseTo(0.04, 9)
    expect(sum(a.injectedBuffs, 'TRUE_DMG', true)).toBeCloseTo(-0.04, 9)
    const me = supported('tb', 1)
    expect(me.self().injectedBuffs!.find((b) => b.stat === 'TRUE_DMG' && !b.damageType)!.target).toBe('selfAndMemosprite')
    expect(sum(me.self().injectedBuffs, 'TRUE_DMG', true)).toBeCloseTo(-0.12, 9)
  })

  it('E4: a holder with no energy gets its switch; a holder with energy gets 6% on its memosprite only', () => {
    const z = supported('z', 4)
    expect(z.team('z').characterConditionals).toMatchObject({ e4TrueDmgBoost: true })
    expect(sum(z.team('z').injectedBuffs, 'TRUE_DMG', true)).toBe(0)
    const a = supported('a', 4)
    expect(a.team('a').characterConditionals).toMatchObject({ e4TrueDmgBoost: false })
    expect(sum(a.team('a').injectedBuffs, 'TRUE_DMG', true)).toBeCloseTo(0.06 - 0.04, 9)
  })
})

describe('CRIT DMG aura', () => {
  it('reads Mem\'s CRIT DMG back from the kernel and hands it to the team while Mem is out', () => {
    const s = setup({ memCd: 2.5 })
    expect(s.self().characterConditionals).toMatchObject({ teamCdBuff: false })
    expect(s.team('a').characterConditionals).toMatchObject({ teamCdBuff: false })
    s.use('skill')
    expect(s.self().characterConditionals).toMatchObject({ teamCdBuff: true })
    expect(s.team('a').characterConditionals!.teamCdBuff).toBe(true)
    expect(s.team('a').characterConditionals!.memCDValue).toBeCloseTo(2.5, 9)
    expect(sum(s.team('a').injectedBuffs, 'CRIT_DMG')).toBe(0)
  })

  it('above the slider\'s 400% the rest is injected', () => {
    const s = setup({ memCd: 5 })
    s.use('skill')
    expect(s.team('a').characterConditionals!.memCDValue).toBe(4)
    expect(sum(s.team('a').injectedBuffs, 'CRIT_DMG')).toBeCloseTo(0.12, 9)
    expect(sum(s.team('a').injectedBuffs, 'UNCONVERTIBLE_CRIT_DMG')).toBeCloseTo(0.12, 9)
  })
})

describe('eidolons and levels', () => {
  it('E3 and E5 raise the multiples by the max levels', () => {
    const e3 = setup({ eidolon: 3 })
    e3.use('skill')
    expect(e3.spec().maxHp).toBeCloseTo(0.86 * HP + 688, 6)
    e3.battle.party.consumeHp(MEM, 3000, 'tb')
    const low = e3.battle.party.get(MEM).hp
    e3.use('skill')
    expect(e3.battle.party.get(MEM).hp - low).toBeCloseTo(0.66 * (0.86 * HP + 688), 6)
    e3.use('basic')
    expect(e3.attacks.at(-1)!.parts[0]!.scaling).toBe(1)
    const s = setup({ eidolon: 5 })
    s.use('basic')
    expect(s.attacks.at(-1)!.parts[0]!.scaling).toBeCloseTo(1.1, 9)
    s.ult()
    expect(s.attacks.at(-1)!.parts[0]!.scaling).toBeCloseTo(2.64, 9)
    s.use('basic')
    expect(s.attacks.at(-1)!.parts.map((p) => p.scaling)).toEqual([expect.closeTo(1.32, 9), expect.closeTo(1.32, 9)])
    s.battle.party.setEnergy('tb', 0)
    s.mem()
    s.mem()
    const baddies = s.attacks.filter((x) => x.ability === 'MEMO_SKILL')
    expect(baddies[0]!.parts.map((p) => p.scaling)).toEqual([expect.closeTo(0.396, 9), expect.closeTo(0.99, 9)])
  })

  it('a level below the maximum scales the multiple and injects the buff differences', () => {
    const levels = maxLevels(table, 0)
    levels.abilities = { basic: 1, skill: 1, ult: 1, talent: 1, memo_skill: 1, memo_talent: 1 }
    const s = setup({ levels, memCd: 2, kit: makeTrailblazerRemembrance('8007', { supportTarget: 'z' }) })
    s.use('basic')
    expect(s.attacks.at(-1)!.parts[0]!.scaling).toBeCloseTo(0.5, 9)
    s.use('skill')
    expect(s.spec().maxHp).toBeLessThan(0.8 * HP + 640)
    const view = new LevelView(table, levels, 0)
    const share = view.delta('memo_talent', '1800703', 0)
    const flat = view.delta('memo_talent', '1800703', 1)
    expect(share).toBeLessThan(0)
    // Mem's CRIT DMG is still read as 200%: the difference is not mixed into the reading.
    expect(s.team('a').characterConditionals!.memCDValue).toBeCloseTo(2, 9)
    expect(sum(s.team('a').injectedBuffs, 'CRIT_DMG')).toBeCloseTo(share * 2 + flat, 9)
    fillCharge(s)
    s.mem()
    expect(sum(s.team('z').injectedBuffs, 'TRUE_DMG')).toBeCloseTo(0.28 + view.delta('memo_skill', '1800707', 0), 9)
  })

  it('E2: another memosprite acting gives 8 energy, once until her next turn', () => {
    for (const [eidolon, gain] of [[1, 0], [2, 8]] as const) {
      const s = setup({ eidolon })
      s.use('skill')
      s.battle.addMemosprite({ id: 'a.sprite', owner: 'a', name: 'x', maxHp: 100, baseAggro: 1, takeTurn: () => {} })
      s.battle.party.setEnergy('tb', 0)
      const act = (kind: 'skill' | 'trigger' = 'skill') => s.battle.performAction('a.sprite', 'x', kind, () => {})
      act('trigger')
      expect(s.energy()).toBe(0)
      s.battle.performAction('a', 'basic', 'basic', () => {})
      s.mem()
      expect(s.energy()).toBe(10) // Mem's own 10, no 8
      s.battle.party.setEnergy('tb', 0)
      act()
      act()
      expect(s.energy()).toBe(gain)
      s.t.bus.emit('turnStart', { unit: 'tb' } as never)
      act()
      expect(s.energy()).toBe(2 * gain)
    }
  })

  it('E4: an ally with no Max Energy using an ability gives 3% Charge (Mem and memosprites count)', () => {
    for (const [eidolon, gain] of [[3, 0], [4, 3]] as const) {
      const s = setup({ eidolon })
      s.use('skill')
      s.battle.removeMemosprite(MEM)
      s.use('skill') // 53
      const at = () => s.q('charge') as number
      let was = at()
      s.battle.performAction('z', 'basic', 'basic', () => {})
      expect(at() - was).toBe(gain)
      was = at()
      s.battle.performAction('a', 'basic', 'basic', () => {})
      s.battle.performAction('z', 'follow', 'trigger', () => {})
      expect(at() - was).toBe(0)
      s.battle.addMemosprite({ id: 'a.sprite', owner: 'a', name: 'x', maxHp: 100, baseAggro: 1, takeTurn: () => {} })
      s.battle.performAction('a.sprite', 'x', 'skill', () => {})
      expect(at() - was).toBe(gain)
    }
  })

  it('E6: the Ultimate CRIT Rate switch', () => {
    expect(setup({ eidolon: 5 }).self().characterConditionals!.e6UltCrBoost).toBe(false)
    expect(setup({ eidolon: 6 }).self().characterConditionals!.e6UltCrBoost).toBe(true)
  })
})

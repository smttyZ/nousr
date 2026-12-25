import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { loadLevelTable, LevelView, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { Saber, saberModifierIds, saberScalings } from './saber'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ids = saberModifierIds('s')

/** Per 100% of a multiple: 1,000 damage. */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      return fakeResult(
        { BASIC: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 1000, scaling: 1 }], ULT: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0, scaling: 0 }] },
        { ATK: 0, DEF: 0, HP: 3000, SPD: 100, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 },
      )
    },
  }
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (name: string, kind: 'basic' | 'ultimate', body: (target: string) => void) => ({
      kind,
      canUse: () => true,
      use: (target = 's') => battle.performAction(self.key, name, kind, () => body(target)),
    })
    return {
      actions: {
        basic: act('basic', 'basic', () => {}),
        energy: act('energy', 'basic', (t) => { battle.party.gainEnergy(t, 100, { fixed: true }) }),
        ultimate: act('ultimate', 'ultimate', () => {}),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

interface Options {
  eidolon?: number
  enemies?: number
  techniques?: boolean
  energy?: number
  energyRegen?: number
  levels?: LevelView
}

function setup(options: Options = {}) {
  const requests: DamageRequest[] = []
  const e = options.eidolon ?? 0
  const member = (key: string, kit: Kit): MemberSetup => ({
    key,
    kit,
    eidolon: key === 's' ? e : 0,
    affinitiveEidolon: false,
    stats: { maxHp: 3000, def: 1000, baseSpd: 100, ...(key === 's' && { energyRegen: options.energyRegen ?? 0 }) },
    kernel: { unit: { characterId: kit.characterId, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
    ...(key === 's' && options.levels && { levels: options.levels }),
  })
  const members = [member('s', Saber), member('a', Ally)]
  const arg: BattleSetup = {
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: options.enemies ?? 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: options.energy ?? 0, skillPoints: 3, techniques: options.techniques ?? false },
    kernel: makeKernel(requests),
  }
  const battle = new Battle(arg)
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const attacks: EngineEvents['attackResolved'][] = []
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })
  const saber = battle.member('s').instance
  const q = (name: string) => saber.quantities![name]!()
  const use = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  const can = (action: string) => saber.actions[action]!.canUse()
  const energy = () => battle.party.get('s').energy
  const setEnergy = (value: number) => battle.party.setEnergy('s', value)
  const state = () => saber.attackerState('enemy1')
  const conditionals = () => state().characterConditionals!
  const injected = (stat: string) => (state().injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
  const has = (id: string) => battle.timeline.modifiers.has('s', id)
  /** The damage of one action of hers: 1,000 per 100% of a multiple. */
  const damage = (action: string) => {
    const before = dealt.length
    use('s', action)
    return dealt.slice(before).reduce((sum, d) => sum + d.damage, 0)
  }
  /** One of her turns as far as durations go. */
  const turn = (phase: 'turnStart' | 'turnEnd', serial: number) =>
    battle.timeline.modifiers.tick({ unit: 's', serial, index: serial, at: 0, cycle: 1 }, phase)
  const ult = () => {
    setEnergy(360)
    use('s', 'ultimate')
  }
  return { battle, requests, dealt, attacks, q, use, can, energy, setEnergy, state, conditionals, injected, has, damage, turn, ult }
}

describe('Saber: the start of battle', () => {
  it('has 1 Core Resonance and her energy raised to 60%', () => {
    const t = setup()
    expect(t.q('core_resonance')).toBe(1)
    expect(t.energy()).toBe(216)
    expect(t.q('mana_burst')).toBe(true)
    expect(t.has(ids.technique)).toBe(false)
  })

  it('leaves higher energy alone, and B2 locked leaves energy as it was', () => {
    expect(setup({ energy: 0.9 }).energy()).toBeCloseTo(324, 9)
    const table = loadLevelTable('1014', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    const t = setup({ energy: 0.25, levels: new LevelView(table, levels, 0) })
    expect(t.energy()).toBeCloseTo(90, 9)
  })

  it('Technique: 2 more Core Resonance and ATK +35% until the end of her second turn', () => {
    const t = setup({ techniques: true })
    expect(t.q('core_resonance')).toBe(3)
    expect(t.injected('ATK_PERCENT')).toBeCloseTo(0.35, 12)
    t.turn('turnStart', 1)
    t.turn('turnEnd', 1)
    t.turn('turnStart', 2)
    expect(t.has(ids.technique)).toBe(true)
    t.turn('turnEnd', 2)
    expect(t.injected('ATK_PERCENT')).toBe(0)
  })
})

describe('Saber: Talent', () => {
  it('an ally Ultimate gives 3 Core Resonance and DMG +60% for 2 turns, counted at the end of her turns', () => {
    const t = setup()
    expect(t.conditionals().talentDmgBuff).toBe(false)
    t.use('a', 'ultimate')
    expect(t.q('core_resonance')).toBe(4)
    expect(t.conditionals().talentDmgBuff).toBe(true)
    t.turn('turnStart', 1)
    t.turn('turnEnd', 1)
    t.turn('turnStart', 2)
    expect(t.conditionals().talentDmgBuff).toBe(true)
    t.turn('turnEnd', 2)
    expect(t.conditionals().talentDmgBuff).toBe(false)
  })

  it('an ally Basic ATK gives nothing, and neither does a summon', () => {
    const t = setup()
    t.use('a', 'basic')
    t.battle.timeline.bus.emit('actionStarted', { actor: 'a', kind: 'ultimate', followUp: false, action: 'x', summon: 'thing' })
    expect(t.q('core_resonance')).toBe(1)
    expect(t.conditionals().talentDmgBuff).toBe(false)
  })

  it('her own Ultimate has the buff and the points before its damage', () => {
    const t = setup()
    t.ult()
    const request = t.requests.find((r) => r.attacker.characterConditionals?.talentDmgBuff !== undefined)!
    expect(request.attacker.characterConditionals!.talentDmgBuff).toBe(true)
    expect(t.q('core_resonance')).toBe(4)
  })
})

describe('Saber: Skill', () => {
  it('without the energy: gains 3 first, then deals 150% and 75%', () => {
    const t = setup()
    t.setEnergy(0)
    const sp = t.battle.skillPoints
    // 150% on the target, 75% on each of the 2 adjacent.
    expect(t.damage('skill')).toBeCloseTo(3000, 6)
    expect(t.q('core_resonance')).toBe(4)
    expect(t.energy()).toBe(30)
    expect(t.battle.skillPoints).toBe(sp - 1)
  })

  it('with exactly enough: each point adds 14% to every target, then all are consumed for 8 energy each', () => {
    const t = setup()
    t.use('a', 'ultimate') // 4 points: 30 + 32 = 62 short of 360
    t.setEnergy(298)
    expect(t.q('skill_fills_energy')).toBe(true)
    const damage = t.damage('skill')
    expect(damage).toBeCloseTo(1000 * (1.5 + 4 * 0.14 + 2 * (0.75 + 4 * 0.14)), 6)
    expect(t.q('core_resonance')).toBe(0)
    expect(t.energy()).toBe(360)
  })

  it('one energy short is not enough', () => {
    const t = setup()
    t.use('a', 'ultimate')
    t.setEnergy(297)
    expect(t.q('skill_fills_energy')).toBe(false)
    t.use('s', 'skill')
    expect(t.q('core_resonance')).toBe(7)
  })

  it('Energy Regeneration Rate scales the Skill\'s 30 but not the 8 per point', () => {
    const t = setup({ energyRegen: 0.2 })
    t.setEnergy(360 - 36 - 8)
    expect(t.q('skill_fills_energy')).toBe(true)
    t.setEnergy(360 - 36 - 9)
    expect(t.q('skill_fills_energy')).toBe(false)
  })

  it('consumed points give flat energy, whatever the Energy Regeneration Rate', () => {
    const t = setup({ energyRegen: 0.5 })
    t.use('a', 'ultimate')
    t.setEnergy(300)
    t.use('s', 'skill')
    // 300 + 30 x 1.5 + 4 x 8 = 377: 17 over the cap.
    expect(t.q('overflow_energy')).toBeCloseTo(17, 9)
  })

  it('with no Core Resonance, a full bar still gains 3 and consumes nothing', () => {
    const t = setup()
    t.use('a', 'ultimate')
    t.setEnergy(360)
    t.use('s', 'skill')
    expect(t.q('core_resonance')).toBe(0)
    t.setEnergy(360)
    t.use('s', 'skill')
    expect(t.q('core_resonance')).toBe(3)
  })

  it('CRIT DMG +50% from the Skill, itself included, for 2 turns', () => {
    const t = setup()
    t.setEnergy(0)
    t.use('s', 'skill')
    expect(t.requests.at(-1)!.attacker.characterConditionals!.cdBuff).toBe(true)
    t.turn('turnEnd', 1)
    t.turn('turnStart', 2)
    expect(t.conditionals().cdBuff).toBe(true)
    t.turn('turnEnd', 2)
    expect(t.conditionals().cdBuff).toBe(false)
  })
})

describe('Saber: Ultimate and Release, the Golden Scepter', () => {
  it('needs 360 energy, pays it, and leaves 5', () => {
    const t = setup()
    t.setEnergy(359)
    expect(t.can('ultimate')).toBe(false)
    t.setEnergy(360)
    expect(t.can('ultimate')).toBe(true)
    // 3 enemies x 280% and 10 bounces of 110%.
    expect(t.damage('ultimate')).toBeCloseTo(1000 * (3 * 2.8 + 10 * 1.1), 6)
    expect(t.energy()).toBe(5)
    expect(t.q('enhanced_basic')).toBe(true)
    const parts = t.attacks.at(-1)!.parts
    expect(parts.map((p) => p.toughness)).toEqual([120, 6])
  })

  it('after it the Skill cannot be used until the Golden Scepter has been', () => {
    const t = setup()
    t.ult()
    expect(t.can('skill')).toBe(false)
    expect(t.conditionals().enhancedBasic).toBe(true)
    t.use('s', 'basic')
    expect(t.can('skill')).toBe(true)
    expect(t.q('enhanced_basic')).toBe(false)
  })

  for (const [enemies, multiple] of [[1, 3.7], [2, 3.0], [3, 1.5], [5, 1.5]] as const) {
    it(`Golden Scepter against ${enemies}: ${multiple * 100}% on each`, () => {
      const t = setup({ enemies })
      t.ult()
      t.setEnergy(0)
      const sp = t.battle.skillPoints
      const before = t.q('core_resonance') as number
      expect(t.damage('basic')).toBeCloseTo(1000 * multiple * enemies, 6)
      expect(t.q('core_resonance')).toBe(before + 2)
      expect(t.energy()).toBe(30)
      expect(t.battle.skillPoints).toBe(sp + 1)
      expect(t.attacks.at(-1)!.parts[0]!.toughness).toBe(60)
    })
  }

  it('the plain Basic ATK: 100%, +1 SP, +20 energy', () => {
    const t = setup()
    t.setEnergy(0)
    const sp = t.battle.skillPoints
    expect(t.damage('basic')).toBeCloseTo(1000, 6)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(sp + 1)
    expect(t.q('core_resonance')).toBe(1)
  })
})

describe('Saber: Mana Burst', () => {
  it('an ally energy gain that lets the Skill fill the bar: 1 SP and she acts at once, once', () => {
    const t = setup() // 216 + 30 + 8 = 254
    const sp = t.battle.skillPoints
    expect(t.q('mana_burst')).toBe(true)
    t.use('a', 'energy') // 316 + 38 = 354, still short
    expect(t.q('mana_burst')).toBe(true)
    t.use('a', 'ultimate') // 3 points: 316 + 30 + 32 = 378
    expect(t.q('mana_burst')).toBe(false)
    expect(t.battle.skillPoints).toBe(sp + 1)
    expect(t.battle.timeline.order()[0]).toMatchObject({ unit: 's', av: 0 })
    t.use('a', 'ultimate')
    expect(t.battle.skillPoints).toBe(sp + 1)
  })

  it('the Golden Scepter gives it back', () => {
    const t = setup()
    t.setEnergy(350)
    t.use('a', 'energy')
    expect(t.q('mana_burst')).toBe(false)
    t.ult()
    expect(t.q('mana_burst')).toBe(false)
    t.setEnergy(0)
    t.use('s', 'basic')
    expect(t.q('mana_burst')).toBe(true)
  })

  it('is looked at when her action has ended, not while the Skill\'s energy lands on unconsumed points', () => {
    const t = setup()
    t.use('a', 'ultimate')
    t.battle.timeline.modifiers.remove('s', ids.talentDmg)
    const before = t.q('mana_burst')
    expect(before).toBe(true)
    t.setEnergy(297) // one short: not enhanced, gains 3, then +30 makes 327 + 30 + 56 = enough
    t.use('s', 'skill')
    expect(t.q('mana_burst')).toBe(false)
    const enough = setup()
    enough.use('a', 'ultimate')
    enough.setEnergy(298) // enhanced: consumes all 4, nothing left to burst with
    enough.use('s', 'skill')
    expect(enough.q('mana_burst')).toBe(true)
  })

  it('B1 locked: no Mana Burst and no CRIT Rate', () => {
    const table = loadLevelTable('1014', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [false, true, true]
    const t = setup({ levels: new LevelView(table, levels, 0) })
    expect(t.q('mana_burst')).toBe(false)
    expect(t.conditionals().crBuff).toBe(false)
    t.ult()
    t.use('s', 'basic')
    expect(t.q('mana_burst')).toBe(false)
  })
})

describe('Saber: overflow energy (B2)', () => {
  it('stores up to 120 and returns it, flat, after the Ultimate', () => {
    const t = setup({ energyRegen: 0.5 })
    t.setEnergy(360)
    t.use('a', 'energy')
    expect(t.q('overflow_energy')).toBe(100)
    t.use('a', 'energy')
    expect(t.q('overflow_energy')).toBe(120)
    t.use('s', 'ultimate')
    expect(t.q('overflow_energy')).toBe(0)
    expect(t.energy()).toBeCloseTo(7.5 + 120, 9)
  })

  it('stores up to 200 at E6', () => {
    const t = setup({ eidolon: 6 })
    t.setEnergy(360)
    for (let i = 0; i < 3; i++) t.use('a', 'energy')
    expect(t.q('overflow_energy')).toBe(200)
  })

  it('B2 locked stores nothing', () => {
    const table = loadLevelTable('1014', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.setEnergy(360)
    t.use('a', 'energy')
    expect(t.q('overflow_energy')).toBe(0)
  })
})

describe('Saber: Crown of the Star and eidolons', () => {
  it('each point gained gives CRIT DMG +4%, up to 8, consumed or not', () => {
    const t = setup()
    expect(t.injected('CRIT_DMG')).toBeCloseTo(0.04, 12)
    t.use('a', 'ultimate')
    expect(t.injected('CRIT_DMG')).toBeCloseTo(0.16, 12)
    t.use('a', 'ultimate')
    t.use('a', 'ultimate')
    expect(t.injected('CRIT_DMG')).toBeCloseTo(0.32, 12)
    expect(t.conditionals().coreResonanceCdBuff).toBe(false)
  })

  it('E1: 1 more after a Basic ATK and after a Skill', () => {
    const t = setup({ eidolon: 1 })
    t.setEnergy(0)
    t.use('s', 'basic')
    expect(t.q('core_resonance')).toBe(2)
    t.use('s', 'skill')
    expect(t.q('core_resonance')).toBe(6)
    expect(setup().injected('DEF_PEN')).toBe(0)
  })

  it('E2: 1% DEF ignore per point gained up to 15, and 7% more per consumed point', () => {
    const t = setup({ eidolon: 2 })
    expect(t.injected('DEF_PEN')).toBeCloseTo(0.01, 12)
    for (let i = 0; i < 6; i++) t.use('a', 'ultimate')
    expect(t.injected('DEF_PEN')).toBeCloseTo(0.15, 12)
    const u = setup({ eidolon: 2 })
    u.use('a', 'ultimate')
    u.setEnergy(300)
    // 4 points at 14% + 7% on top of 150% and 75%. E1's point comes after.
    expect(u.damage('skill')).toBeCloseTo(1000 * (1.5 + 4 * 0.21 + 2 * (0.75 + 4 * 0.21)), 6)
    expect(u.q('core_resonance')).toBe(1)
  })

  it('E4: Wind RES PEN 8%, 4% more after each Ultimate up to 3', () => {
    const t = setup({ eidolon: 4 })
    expect(t.injected('RES_PEN')).toBeCloseTo(0.08, 12)
    for (const expected of [0.12, 0.16, 0.2, 0.2]) {
      t.ult()
      expect(t.injected('RES_PEN')).toBeCloseTo(expected, 12)
      t.use('s', 'basic')
    }
    expect(setup({ eidolon: 3 }).injected('RES_PEN')).toBe(0)
  })

  it('E6: 300 flat energy after the 1st, 4th and 7th Ultimate', () => {
    const t = setup({ eidolon: 6, energyRegen: 0.5 })
    const gained: number[] = []
    for (let i = 0; i < 7; i++) {
      t.battle.party.setEnergy('s', 360)
      t.use('s', 'ultimate')
      gained.push(t.energy())
      t.use('s', 'basic')
    }
    expect(gained.map((g) => g > 300)).toEqual([true, false, false, true, false, false, true])
    expect(gained[0]).toBeCloseTo(307.5, 9)
  })

  it('E3 and E5 raise the multiples', () => {
    expect(saberScalings(2)).toMatchObject({ basic: 1, ult: 2.8, skill: 1.5, talentDmg: 0.6 })
    expect(saberScalings(3)).toMatchObject({ basic: 1.1, ult: 3.08, bounce: 1.21, scepter: 1.65, scepterOne: 2.42, skill: 1.5 })
    expect(saberScalings(5)).toMatchObject({ skill: 1.65, skillAdjacent: 0.825, skillPerPoint: 0.154, talentDmg: 0.66 })
  })
})

describe('Saber: levels below the maximum', () => {
  const table = loadLevelTable('1014', 0)!
  const low = () => {
    const levels = maxLevels(table, 0)
    levels.abilities = { basic: 1, skill: 1, ult: 1, talent: 1 }
    return new LevelView(table, levels, 0)
  }

  it('scales every multiple and lowers the Talent DMG buff', () => {
    const t = setup({ levels: low(), enemies: 1 })
    t.setEnergy(0)
    expect(t.damage('basic')).toBeCloseTo(500, 6)
    expect(t.damage('skill')).toBeCloseTo(750, 6)
    t.use('a', 'ultimate')
    expect(t.injected('DMG_PERCENT')).toBeCloseTo(-0.3, 9)
    t.setEnergy(360)
    expect(t.damage('ultimate')).toBeCloseTo(1000 * (1.4 + 10 * 0.55), 6)
    expect(t.damage('basic')).toBeCloseTo(1000 * (0.75 + 1.1), 6)
  })

  it('scales the per-point multiple and the two-enemy extra', () => {
    const t = setup({ levels: low(), enemies: 2 })
    t.use('a', 'ultimate')
    t.setEnergy(300)
    expect(t.damage('skill')).toBeCloseTo(1000 * (0.75 + 4 * 0.07 + 0.375 + 4 * 0.07), 6)
    t.setEnergy(360)
    t.use('s', 'ultimate')
    expect(t.damage('basic')).toBeCloseTo(2 * 1000 * 1.5, 6)
  })
})

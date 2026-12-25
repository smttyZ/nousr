import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents, TickPhase } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import {
  TrailblazerElation,
  TrailblazerElationStelle,
  TRAILBLAZER_E2,
  TRAILBLAZER_E4,
  TRAILBLAZER_E6,
  TRAILBLAZER_ULT_CD,
} from './trailblazerElation'
import { YaoGuang } from './yaoGuang'

const profile = loadEnemyProfile('generic-moc')
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** A different price for each hit, so a part priced from the wrong one shows. */
const RATE = { basic: 1000, skill: 2000, talent: 300, elation: 500 }

function recording() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const boon = request.attacker.characterConditionals?.certifiedBanger === true
      return fakeResult({
        BASIC: [{ damage: RATE.basic, scaling: 1 }, ...(boon ? [{ damage: RATE.talent, scaling: 1 }] : [])],
        SKILL: [{ damage: RATE.skill, scaling: 1 }, ...(boon ? [{ damage: RATE.talent, scaling: 1 }] : [])],
        ELATION_SKILL: [{ damage: RATE.elation, scaling: 1 }],
        ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 0, scaling: h.multiple })) }),
      })
    },
  }
  return { kernel, requests }
}

/** An ally with no Elation Skill. */
const plain: Kit = {
  characterId: 'plain',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

/** Another Elation character that only records what its Elation Skill is used with, and what was on it then. */
const uses: Array<{ punchline: number, instant: boolean, critDmg: boolean, banger: number }> = []
const dummy: Kit = {
  ...plain,
  characterId: 'dummy',
  path: 'Elation',
  create: (battle, self) => ({
    ...plain.create(battle, self),
    elationSkill: {
      order: 500,
      use: (use) =>
        battle.performAction(self.key, 'elation_skill', 'elationSkill', () => {
          uses.push({
            punchline: use.punchline,
            instant: use.instant,
            critDmg: battle.timeline.modifiers.has(self.key, TRAILBLAZER_ULT_CD),
            banger: battle.elation.certifiedBanger(self.key),
          })
        }),
    },
  }),
}

interface Options {
  eidolon?: number
  enemyCount?: number
  skillPoints?: number
  levels?: LevelView
  kit?: Kit
  other?: Kit
}

const member = (key: string, kit: Kit, eidolon: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

/** The Trailblazer, an ally without and one with an Elation Skill: built but not run, actions used by hand. */
function setup(options: Options = {}) {
  uses.length = 0
  const { kernel, requests } = recording()
  const battle = new Battle({
    members: [
      member('tb', options.kit ?? TrailblazerElation, options.eidolon ?? 0, options.levels),
      member('plain', plain, 0),
      member('dummy', options.other ?? dummy, 0),
    ],
    policy: [],
    profile,
    enemyCount: options.enemyCount ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: options.skillPoints ?? 3, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  battle.elation.start()
  const tb = battle.member('tb')
  const basic = () => tb.instance.actions.basic!.use()
  const skill = () => tb.instance.actions.skill!.use()
  const ult = (target = 'dummy') => tb.instance.actions.ultimate!.use(target)
  const elationSkill = (punchline = 20) => battle.elation.useElationSkill('tb', punchline)
  const sum = (ability: string) => dealt.filter((d) => d.ability === ability).reduce((n, d) => n + d.damage, 0)
  let serial = 100
  const tick = (unit: string, phase: TickPhase) => {
    serial += 1
    battle.timeline.modifiers.tick({ unit, serial, index: serial, at: 0, cycle: 1 }, phase)
  }
  const turn = (unit: string) => {
    tick(unit, 'turnStart')
    tick(unit, 'turnEnd')
  }
  const clearBanger = () => {
    for (const m of battle.members) {
      for (const x of battle.timeline.modifiers.on(m.key)) if (battle.elation.isCertifiedBanger(x)) battle.timeline.modifiers.remove(m.key, x.id)
    }
  }
  const energy = () => battle.party.get('tb').energy
  const self = (enemy = battle.primary) => tb.instance.attackerState(enemy)
  const team = (who = 'plain', enemy = battle.primary) => tb.instance.teammateState(battle.member(who), enemy)
  /** The conditionals the kernel was asked with for the last attack of `ability`'s kind. */
  const asked = () => requests.at(-1)!.attacker.characterConditionals!
  const q = (name: string) => tb.instance.quantities![name]!()
  const has = (unit: string, id: string) => battle.timeline.modifiers.has(unit, id)
  return { battle, requests, dealt, actions, tb, basic, skill, ult, elationSkill, sum, tick, turn, clearBanger, energy, self, team, asked, q, has }
}

const punchline = (t: ReturnType<typeof setup>) => t.battle.elation.punchline

describe('the kit', () => {
  it('is an Elation Lightning character with 160 energy and Participant ID 120, under both ids', () => {
    for (const [kit, id] of [[TrailblazerElation, '8009'], [TrailblazerElationStelle, '8010']] as const) {
      expect([kit.characterId, kit.path, kit.element, kit.maxEnergy]).toEqual([id, 'Elation', 'Lightning', 160])
      expect(setup({ kit }).tb.instance.elationSkill!.order).toBe(120)
    }
  })
})

describe('Basic ATK, Skill and Talent', () => {
  it('Basic: +20 energy and the Talent 10, +1 SP, +3 Punchline, 100% (110% at E5)', () => {
    const t = setup()
    const before = punchline(t)
    t.basic()
    expect(t.energy()).toBe(30)
    expect(t.battle.skillPoints).toBe(4)
    expect(punchline(t) - before).toBe(3)
    expect(t.sum('BASIC')).toBeCloseTo(RATE.basic, 6)
    const e5 = setup({ eidolon: 5 })
    e5.basic()
    expect(e5.sum('BASIC')).toBeCloseTo(1.1 * RATE.basic, 6)
  })

  it('the Talent energy is fixed: Energy Regeneration Rate scales the Basic only', () => {
    const t = setup()
    t.battle.party.setStats('tb', { energyRegen: 0.5 })
    t.basic()
    expect(t.energy()).toBeCloseTo(30 + 10, 9)
  })

  it('a teammate\'s action triggers no Talent', () => {
    const t = setup()
    const before = punchline(t)
    t.battle.attack({ attacker: 'plain', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    t.battle.member('plain').instance.actions.basic!.use()
    expect([t.energy(), punchline(t) - before]).toEqual([0, 0])
  })

  it('Skill: -1 SP, +30 energy (+10), 60% to every enemy and a 30% Elation hit, then +20 Certified Banger', () => {
    const t = setup({ enemyCount: 3 })
    t.skill()
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(40)
    expect(t.sum('SKILL')).toBeCloseTo(3 * (0.6 * RATE.skill + 0.3 * RATE.talent), 6)
    // 20 at the start of battle plus 20 from the Skill.
    expect(t.q('certified_banger')).toBe(40)
  })

  it('E3: 66% and 33%', () => {
    const t = setup({ eidolon: 3 })
    t.skill()
    expect(t.sum('SKILL')).toBeCloseTo(0.66 * RATE.skill + 0.33 * RATE.talent, 6)
  })

  it('the Elation hit counts the highest Certified Banger among allies, as held before the Skill\'s own +20', () => {
    const t = setup()
    t.battle.elation.gainCertifiedBanger('dummy', 50)
    t.skill()
    expect(t.asked().certifiedBangerStacks).toBe(70)
    expect(t.asked().certifiedBanger).toBe(true)
  })

  it('without Certified Banger of her own there is no Elation hit, whatever allies hold, and the first Skill gains it only after', () => {
    const t = setup()
    t.clearBanger()
    t.battle.elation.gainCertifiedBanger('dummy', 50)
    t.skill()
    expect(t.sum('SKILL')).toBeCloseTo(0.6 * RATE.skill, 6)
    expect(t.asked().certifiedBanger).toBe(false)
    expect(t.q('certified_banger')).toBe(20)
  })

  it('needs a Skill Point', () => {
    expect(setup({ skillPoints: 0 }).tb.instance.actions.skill!.canUse()).toBe(false)
    expect(setup({ skillPoints: 1 }).tb.instance.actions.skill!.canUse()).toBe(true)
  })

  it('the Skill\'s Certified Banger is counted down at the end of her turns, 2 of them', () => {
    const t = setup()
    t.clearBanger()
    t.skill()
    t.tick('tb', 'turnStart')
    t.tick('tb', 'turnStart')
    t.tick('tb', 'turnEnd')
    expect(t.q('certified_banger')).toBe(20)
    t.tick('tb', 'turnEnd')
    expect(t.q('certified_banger')).toBe(0)
  })
})

describe('trace B3', () => {
  it('gives 2 more Certified Banger on the next Skill after an ally\'s Elation Skill, before its damage, once', () => {
    const t = setup()
    t.battle.elation.useElationSkill('dummy', 20)
    t.battle.elation.useElationSkill('dummy', 20)
    expect(t.q('b3_ready')).toBe(true)
    t.skill()
    // 20 at the start + 2, seen by the Elation hit; then + 20.
    expect(t.asked().certifiedBangerStacks).toBe(22)
    expect(t.q('certified_banger')).toBe(42)
    t.skill()
    expect(t.q('certified_banger')).toBe(62)
  })

  it('counts her own Elation Skill, and nothing when locked', () => {
    const own = setup()
    own.elationSkill()
    expect(own.q('b3_ready')).toBe(true)
    const table = loadLevelTable('8009', 0)!
    const levels = maxLevels(table, 0)
    const locked = setup({ levels: new LevelView(table, { ...levels, majorTraces: [true, true, false] }, 0) })
    locked.battle.elation.useElationSkill('dummy', 20)
    expect(locked.q('b3_ready')).toBe(false)
  })
})

describe('Ultimate', () => {
  it('needs 160 energy and an ally character as its target', () => {
    const t = setup()
    t.battle.party.setEnergy('tb', 159)
    expect(t.tb.instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('tb', 160)
    expect(t.tb.instance.actions.ultimate!.canUse()).toBe(true)
    expect(() => t.tb.instance.actions.ultimate!.use()).toThrow(/needs a target/)
    expect(() => t.ult(t.battle.primary)).toThrow(/not an ally/)
    t.battle.party.takeDamage('dummy', 1e12, t.battle.primary)
    expect(() => t.ult('dummy')).toThrow(/downed/)
  })

  it('on an Elation character: +5 Punchline, +1 SP, +5 energy, the buff, +10 Certified Banger, then their Elation Skill with 20', () => {
    const t = setup()
    t.battle.party.setEnergy('tb', 160)
    const before = punchline(t)
    t.ult('dummy')
    expect(t.energy()).toBe(5)
    expect(punchline(t) - before).toBe(5)
    expect(t.battle.skillPoints).toBe(4)
    // 20 at the start + 10, both on the target when its skill runs.
    expect(uses).toEqual([{ punchline: 20, instant: false, critDmg: true, banger: 30 }])
    // The inserted Elation Skill is an action of its own, after the Ultimate has resolved.
    expect(t.actions.map((a) => [a.actor, a.kind])).toEqual([['tb', 'ultimate'], ['dummy', 'elationSkill']])
    expect(t.battle.timeline.gauge('dummy')).toBeCloseTo(10000, 6)
  })

  it('on Yao Guang: her real Elation Skill is dealt, with 20 Punchline, and its Punchline is not consumed', () => {
    const t = setup({ other: YaoGuang })
    const before = punchline(t)
    t.ult('dummy')
    expect(t.actions.map((a) => [a.actor, a.action])).toEqual([['tb', 'ultimate'], ['dummy', 'elation_skill']])
    const request = t.requests.findLast((r) => r.attacker.characterId === '1502')!
    expect(request.attacker.characterConditionals!.punchlineStacks).toBe(20)
    // 100% AoE + 5 x 20% bounces on one enemy.
    expect(t.sum('ELATION_SKILL')).toBeCloseTo(2 * RATE.elation, 6)
    // The Trailblazer's buff is on her switches while she deals it.
    expect(request.teammates[0]!.characterConditionals!.ultCdBuff).toBe(true)
    expect(punchline(t) - before).toBe(5)
    expect(t.battle.elation.certifiedBanger('dummy')).toBe(30)
  })

  it('on a character without an Elation Skill: 50% advance, no Certified Banger', () => {
    const t = setup()
    t.ult('plain')
    expect(t.battle.timeline.gauge('plain')).toBeCloseTo(5000, 6)
    expect(t.battle.elation.certifiedBanger('plain')).toBe(0)
    expect(uses).toEqual([])
    expect(t.has('plain', TRAILBLAZER_ULT_CD)).toBe(true)
  })

  it('on herself: her own Elation Skill, with 20', () => {
    const t = setup({ enemyCount: 3 })
    t.ult('tb')
    expect(t.actions.map((a) => [a.actor, a.kind])).toEqual([['tb', 'ultimate'], ['tb', 'elationSkill']])
    expect(t.asked()).toMatchObject({ punchlineStacks: 20, ultCdBuff: true })
    // Talent: the Elation Skill is an attack.
    expect(t.energy()).toBe(5 + 5 + 10)
  })

  it('the CRIT DMG lasts 3 of the target\'s turns, counted at their end', () => {
    const t = setup()
    t.ult('plain')
    t.turn('plain')
    t.turn('plain')
    t.tick('plain', 'turnStart')
    t.turn('tb')
    expect(t.has('plain', TRAILBLAZER_ULT_CD)).toBe(true)
    t.tick('plain', 'turnEnd')
    expect(t.has('plain', TRAILBLAZER_ULT_CD)).toBe(false)
  })

  it('trace B2 locked: no Skill Point, and the 15% CRIT Rate Fribbels applies is taken off', () => {
    const table = loadLevelTable('8009', 0)!
    const levels = maxLevels(table, 0)
    const t = setup({ levels: new LevelView(table, { ...levels, majorTraces: [true, false, true] }, 0) })
    t.ult('plain')
    expect(t.battle.skillPoints).toBe(3)
    expect(t.self().injectedBuffs).toEqual([expect.objectContaining({ stat: 'CRIT_RATE', value: -0.15, target: 'self' })])
    expect(setup().self().injectedBuffs).toEqual([])
  })
})

describe('switches', () => {
  it('are all off before anything is used, for her and for a teammate', () => {
    const t = setup({ eidolon: 6 })
    expect(t.self().characterConditionals).toMatchObject({ ultCdBuff: false, e2UltElation: false, e4Vulnerability: false, e6CritDmg: false })
    expect(t.team().characterConditionals).toEqual({ ultCdBuff: false, e2UltElation: false, e4Vulnerability: false })
    expect(t.self().characterConditionals).toMatchObject({ atkToElation: true, punchlineStacks: 0 })
  })

  it('trace B1 locked: no ATK to Elation', () => {
    const table = loadLevelTable('8009', 0)!
    const levels = maxLevels(table, 0)
    const t = setup({ levels: new LevelView(table, { ...levels, majorTraces: [false, true, true] }, 0) })
    expect(t.self().characterConditionals!.atkToElation).toBe(false)
  })

  it('the Ultimate and E2 switches are on for the target only', () => {
    const t = setup({ eidolon: 2 })
    t.ult('plain')
    expect(t.team('plain').characterConditionals).toMatchObject({ ultCdBuff: true, e2UltElation: true })
    expect(t.team('dummy').characterConditionals).toMatchObject({ ultCdBuff: false, e2UltElation: false })
    expect(t.self().characterConditionals).toMatchObject({ ultCdBuff: false, e2UltElation: false })
  })

  it('E2: none below E2, and 2 turns', () => {
    const e1 = setup({ eidolon: 1 })
    e1.ult('plain')
    expect(e1.has('plain', TRAILBLAZER_E2)).toBe(false)
    const t = setup({ eidolon: 2 })
    t.ult('plain')
    t.turn('plain')
    expect(t.has('plain', TRAILBLAZER_E2)).toBe(true)
    t.turn('plain')
    expect(t.has('plain', TRAILBLAZER_E2)).toBe(false)
  })

  it('a level below the maximum injects the difference in CRIT DMG only while the buff is held', () => {
    const table = loadLevelTable('8009', 0)!
    const levels = maxLevels(table, 0)
    const low = new LevelView(table, { ...levels, abilities: { basic: 1, skill: 1, ult: 1, talent: 1, elation: 1 } }, 0)
    const t = setup({ levels: low })
    expect(t.team('plain').injectedBuffs).toEqual([])
    t.ult('plain')
    expect(t.team('plain').injectedBuffs![0]!.stat).toBe('CRIT_DMG')
    expect(t.team('plain').injectedBuffs![0]!.value).toBeCloseTo(0.3 - 0.5, 9)
    expect(t.team('dummy').injectedBuffs).toEqual([])
    t.basic()
    expect(t.sum('BASIC')).toBeCloseTo(0.5 * RATE.basic, 6)
    t.skill()
    expect(t.sum('SKILL')).toBeCloseTo(0.3 * RATE.skill + 0.15 * RATE.talent, 6)
    t.elationSkill()
    expect(t.sum('ELATION_SKILL')).toBeCloseTo((8 * 0.1 + 0.3) * RATE.elation, 6)
  })

  it('a low level of the other id reads its own table ids', () => {
    const table = loadLevelTable('8009', 0)!
    const renamed = JSON.parse(JSON.stringify(table).replaceAll('"8009', '"8010'))
    const levels = maxLevels(renamed, 0)
    const low = new LevelView(renamed, { ...levels, abilities: { basic: 1, skill: 1, ult: 1, talent: 1, elation: 1 } }, 0)
    const t = setup({ kit: TrailblazerElationStelle, levels: low })
    t.basic()
    expect(t.sum('BASIC')).toBeCloseTo(0.5 * RATE.basic, 6)
  })
})

describe('Elation Skill', () => {
  it('+5 energy (+10 Talent), +3 Punchline, 8 x 20% and 60% split: 220% over all enemies, whatever their number', () => {
    for (const enemyCount of [1, 3]) {
      const t = setup({ enemyCount })
      const before = punchline(t)
      t.elationSkill()
      expect(t.sum('ELATION_SKILL')).toBeCloseTo(2.2 * RATE.elation, 6)
      expect(t.energy()).toBe(15)
      expect(punchline(t) - before).toBe(3)
      expect(t.asked().punchlineStacks).toBe(20)
    }
  })

  it('E3 21% and 63%, E5 22% and 66%', () => {
    for (const [eidolon, total] of [[3, 8 * 0.21 + 0.63], [5, 8 * 0.22 + 0.66]] as const) {
      const t = setup({ eidolon })
      t.elationSkill()
      expect(t.sum('ELATION_SKILL')).toBeCloseTo(total * RATE.elation, 6)
    }
  })

  it('takes 60 Toughness from every enemy, from the split hit only', () => {
    const t = setup({ enemyCount: 3 })
    const before = t.battle.enemies.ids.map((id) => t.battle.enemies.toughness(id))
    t.elationSkill()
    t.battle.enemies.ids.forEach((id, i) => expect(before[i]! - t.battle.enemies.toughness(id)).toBeCloseTo(60, 6))
  })

  it('runs in a natural Aha Instant with the live Punchline', () => {
    const t = setup()
    t.battle.elation.takeTurn({ unit: 'aha', serial: 1, index: 1, at: 0, cycle: 1 })
    // 2 Elation characters give 2 at the start; she goes first (120 < 500), so the dummy sees her Talent's 3 as well.
    expect(t.requests.at(-1)!.attacker.characterConditionals!.punchlineStacks).toBe(2)
    expect(uses[0]).toMatchObject({ punchline: 5, instant: true })
  })

  it('E4: +10% DMG taken on every enemy, on before its own damage, 2 of their turns', () => {
    const t = setup({ eidolon: 4, enemyCount: 3 })
    t.elationSkill()
    expect(t.asked().e4Vulnerability).toBe(true)
    const [first, second] = t.battle.enemies.ids
    expect(t.battle.enemies.ids.every((id) => t.has(id, TRAILBLAZER_E4))).toBe(true)
    expect(t.team('plain', second).characterConditionals!.e4Vulnerability).toBe(true)
    t.turn(first!)
    expect(t.has(first!, TRAILBLAZER_E4)).toBe(true)
    t.tick(first!, 'turnStart')
    expect(t.has(first!, TRAILBLAZER_E4)).toBe(true)
    t.tick(first!, 'turnEnd')
    expect(t.has(first!, TRAILBLAZER_E4)).toBe(false)
    const e3 = setup({ eidolon: 3 })
    e3.elationSkill()
    expect(e3.has(e3.battle.primary, TRAILBLAZER_E4)).toBe(false)
  })

  it('E6: CRIT DMG from before its own damage, 3 turns counted at the end of hers', () => {
    const t = setup({ eidolon: 6 })
    t.elationSkill()
    expect(t.asked().e6CritDmg).toBe(true)
    t.turn('tb')
    t.turn('tb')
    t.tick('tb', 'turnStart')
    expect(t.has('tb', TRAILBLAZER_E6)).toBe(true)
    t.tick('tb', 'turnEnd')
    expect(t.has('tb', TRAILBLAZER_E6)).toBe(false)
    const e5 = setup({ eidolon: 5 })
    e5.elationSkill()
    expect(e5.has('tb', TRAILBLAZER_E6)).toBe(false)
  })
})

describe('E1', () => {
  it('stacks a Skill at a time to 3, adds 2 Certified Banger each to the next Ultimate, and is used up', () => {
    const t = setup({ eidolon: 1, skillPoints: 5 })
    for (let i = 0; i < 4; i++) t.skill()
    expect(t.q('e1_stacks')).toBe(3)
    t.ult('dummy')
    expect(t.battle.elation.certifiedBanger('dummy')).toBe(20 + 10 + 6)
    expect(t.q('e1_stacks')).toBe(0)
    t.ult('dummy')
    expect(t.battle.elation.certifiedBanger('dummy')).toBe(36 + 10)
  })

  it('keeps the stacks on a target without an Elation Skill, and has none below E1', () => {
    const t = setup({ eidolon: 1 })
    t.skill()
    t.ult('plain')
    expect(t.q('e1_stacks')).toBe(1)
    const e0 = setup()
    e0.skill()
    expect(e0.q('e1_stacks')).toBe(0)
  })
})

describe('the ascended path (Plot Armor)', () => {
  it('gives the CRIT DMG buff to every ally, the other effects to the target only', () => {
    const t = setup({ eidolon: 2 })
    t.battle.elation.setAscension('test', { level: 1, refund: 0.1 })
    t.ult('plain')
    for (const unit of ['tb', 'plain', 'dummy']) expect(t.has(unit, TRAILBLAZER_ULT_CD)).toBe(true)
    expect(t.has('dummy', TRAILBLAZER_E2)).toBe(false)
    expect(uses).toEqual([])
  })

  it('refuses an Ultimate on Aha, which it cannot model', () => {
    const t = setup({ other: { ...dummy, characterId: '1511' } })
    t.battle.elation.setAscension('test', { level: 1, refund: 0.1 })
    expect(() => t.ult('dummy')).toThrow(/Plot Armor/)
  })
})

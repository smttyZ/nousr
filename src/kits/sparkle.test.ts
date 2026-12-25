import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { isDefDownState } from '../equipment/defDownStates'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import { Sparkle, SPARKLE_E1_SPD, SPARKLE_E2_DEF, SPARKLE_SKILL, sparkleScalings } from './sparkle'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** The CRIT DMG the fake kernel reports for Sparkle, without any self buff of the kit. */
const makeKernel = (cd: { value: number }): DamageKernel => ({
  actionDamage(request) {
    const injected = (request.injectedBuffs ?? []).filter((b) => b.stat === 'CRIT_DMG').reduce((t, b) => t + b.value, 0)
    return fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }, { ...ZERO_STATS, CD: cd.value + injected })
  },
})

/** An ally whose Skill spends `cost` Skill Points and hits, and whose Basic ATK hits. */
const ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
      skill: {
        kind: 'skill',
        canUse: () => true,
        use: (cost) => battle.performAction(self.key, 'skill', 'skill', () => battle.spendSkillPoints(Number(cost ?? 1))),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, kit: Kit, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key,
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: kit === Sparkle ? '1306b1' : 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  ...extra,
})

const levels = (e: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1306', 1)!
  const l = maxLevels(table, e)
  change(l)
  return new LevelView(table, l, e)
}

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  sp?: number
  techniques?: boolean
  member?: Partial<MemberSetup>
}

function setup(options: Options = {}) {
  const { eidolon = 0, sp = 5, techniques = false, member: over, ...rest } = options
  const cd = { value: 2 }
  const members = [member('sparkle', Sparkle, { eidolon, ...over }), member('dps', ally), member('sup', ally)]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: 2,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: sp, techniques },
    kernel: makeKernel(cd),
    ...rest,
  })
  const kit = battle.member('sparkle').instance
  const act = kit.actions
  const dps = battle.member('dps').instance.actions
  const told = (key: string) => kit.teammateState(battle.member(key), battle.primary)
  const cond = (key: string) => told(key).characterConditionals!
  const own = () => kit.attackerState(battle.primary)
  const read = (name: string) => kit.quantities![name]!()
  const mods = battle.timeline.modifiers
  const energy = () => battle.party.get('sparkle').energy
  const turnEnd = (unit: string) => battle.timeline.bus.emit('turnEnd', { unit, serial: 99, index: 1, at: 0, cycle: 1 })
  const turnStart = (unit: string) => battle.timeline.bus.emit('turnStart', { unit, serial: 99, index: 1, at: 0, cycle: 1 })
  return { battle, kit, act, dps, told, cond, own, read, mods, energy, turnEnd, turnStart, cd }
}

describe('Sparkle: numbers from the text', () => {
  it('by eidolon', () => {
    expect(sparkleScalings(0)).toEqual({ basic: 1, skillShare: 0.24, skillFlat: 0.45, cipherPerStack: 0.06, figmentPerStack: 0.04, ultSkillPoints: 6, maxSkillPointRaise: 2 })
    expect(sparkleScalings(3)).toMatchObject({ basic: 1.1, skillShare: 0.264, skillFlat: 0.486, cipherPerStack: 0.06 })
    expect(sparkleScalings(4)).toMatchObject({ ultSkillPoints: 7, maxSkillPointRaise: 3, figmentPerStack: 0.04 })
    expect(sparkleScalings(5)).toMatchObject({ cipherPerStack: 0.0648, figmentPerStack: 0.044 })
  })

  it('Basic ATK: +1 SP and 20 + 10 energy (Almanac), 20 with the trace locked', () => {
    const t = setup({ sp: 2 })
    t.act.basic!.use()
    expect(t.battle.skillPoints).toBe(3)
    expect(t.energy()).toBe(30)
    const locked = setup({ sp: 2, member: { levels: levels(0, (l) => { l.majorTraces[0] = false }) } })
    locked.act.basic!.use()
    expect(locked.energy()).toBe(20)
  })

  it('raises the Skill Point limit by 2, by 3 from E4, and takes it back when downed', () => {
    expect(setup().battle.maxSkillPoints).toBe(7)
    expect(setup({ eidolon: 4 }).battle.maxSkillPoints).toBe(8)
    const t = setup()
    t.battle.timeline.bus.emit('unitDowned', { unit: 'sparkle', at: 0 })
    expect(t.battle.maxSkillPoints).toBe(5)
  })
})

describe('Sparkle: Skill', () => {
  it('spends 1 SP, gives 30 energy, advances the ally 50%, and keeps her CRIT DMG from the cast', () => {
    const t = setup()
    const before = t.battle.timeline.av('dps')
    t.act.skill!.use('dps')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy()).toBe(30)
    expect(t.battle.timeline.av('dps')).toBeCloseTo(before / 2, 9)
    t.cd.value = 3
    expect(t.cond('dps')).toMatchObject({ skillBuffs: true, teammateCDValue: 2 })
    expect(t.cond('sup')).toMatchObject({ skillBuffs: false, teammateCDValue: 0 })
  })

  it('on herself: no advance; the buff is injected from the reading without her own boost', () => {
    const t = setup()
    const before = t.battle.timeline.av('sparkle')
    t.act.skill!.use('sparkle')
    expect(t.battle.timeline.av('sparkle')).toBeCloseTo(before, 9)
    const cdOf = () => t.own().injectedBuffs!.find((b) => b.stat === 'CRIT_DMG')!.value
    expect(cdOf()).toBeCloseTo(0.45 + 0.24 * 2, 9)
    expect(t.own().characterConditionals).toMatchObject({ skillBuffs: false })
    expect(t.own().injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'RES_PEN', value: 0.1 }))
    t.act.skill!.use('sparkle')
    expect(cdOf()).toBeCloseTo(0.45 + 0.24 * 2, 9)
  })

  it('on herself at E6: the share of her CRIT DMG is 30% higher', () => {
    const t = setup({ eidolon: 6 })
    t.act.skill!.use('sparkle')
    expect(t.own().injectedBuffs!.find((b) => b.stat === 'CRIT_DMG')!.value).toBeCloseTo(0.486 + (0.264 + 0.3) * 2, 9)
  })

  it('lasts 2 turns of the holder, counted at their end', () => {
    const t = setup()
    t.act.skill!.use('dps')
    expect(t.mods.get('dps', SPARKLE_SKILL)).toMatchObject({ turnsLeft: 2, duration: { tick: 'turnEnd', clock: 'dps' } })
  })

  it('needs a living ally', () => {
    const t = setup()
    expect(() => t.act.skill!.use()).toThrow(/target/)
    expect(() => t.act.skill!.use('nobody')).toThrow(/not an ally/)
  })

  it('cannot be used without a Skill Point', () => {
    expect(setup({ sp: 0 }).act.skill!.canUse()).toBe(false)
  })
})

describe('Sparkle: Talent', () => {
  it('a stack per Skill Point consumed, at most 3, lasting 2 of her turns', () => {
    const t = setup()
    t.dps.skill!.use('2')
    expect(t.read('figment_stacks')).toBe(2)
    expect(t.cond('dps').talentStacks).toBe(2)
    expect(t.own().characterConditionals).toMatchObject({ talentStacks: 2 })
    t.dps.skill!.use('2')
    expect(t.read('figment_stacks')).toBe(3)
    expect(t.mods.get('sparkle', 'sparkle.figment')).toMatchObject({ turnsLeft: 2, duration: { tick: 'turnEnd', clock: 'sparkle' } })
  })

  it('counts her own Skill and ignores a gain', () => {
    const t = setup({ sp: 2 })
    t.act.basic!.use()
    expect(t.read('figment_stacks')).toBe(0)
    t.act.skill!.use('dps')
    expect(t.read('figment_stacks')).toBe(1)
  })

  it('E2: a DEF reduction debuff on every enemy, per stack; not below E2', () => {
    const t = setup({ eidolon: 2 })
    t.dps.skill!.use('2')
    for (const enemy of t.battle.enemies.ids) {
      const m = t.mods.get(enemy, SPARKLE_E2_DEF)!
      expect(m).toMatchObject({ debuff: true, stacks: 2 })
      expect(isDefDownState(m)).toBe(true)
    }
    expect(t.cond('dps').e2DefPen).toBe(true)
    const e0 = setup()
    e0.dps.skill!.use('1')
    expect(e0.mods.get(e0.battle.primary, SPARKLE_E2_DEF)).toBeUndefined()
    expect(e0.cond('dps').e2DefPen).toBe(false)
    const e1 = setup({ eidolon: 1 })
    e1.dps.skill!.use('1')
    expect(e1.mods.get(e1.battle.primary, SPARKLE_E2_DEF)).toBeUndefined()
  })

  it('a consumption by something that is not an ally character gives no stack', () => {
    const t = setup()
    t.battle.spendSkillPoints(1, 'a-memosprite')
    expect(t.read('figment_stacks')).toBe(0)
  })
})

describe('Sparkle: Ultimate', () => {
  it('recovers 6, records the overflow up to 10 and refills at an ally turn end only', () => {
    const t = setup({ sp: 5 })
    t.battle.party.setEnergy('sparkle', 110)
    t.act.ultimate!.use()
    expect(t.battle.skillPoints).toBe(7)
    expect(t.read('recorded_skill_points')).toBe(4)
    expect(t.energy()).toBe(5)
    t.battle.spendSkillPoints(3, 'dps')
    t.turnEnd(t.battle.primary)
    expect(t.battle.skillPoints).toBe(4)
    t.turnEnd('dps')
    expect(t.battle.skillPoints).toBe(7)
    expect(t.read('recorded_skill_points')).toBe(1)
  })

  it('the record stops at 10', () => {
    const t = setup({ sp: 5, eidolon: 4 })
    for (let i = 0; i < 2; i++) {
      t.battle.party.setEnergy('sparkle', 110)
      t.act.ultimate!.use()
    }
    // limit 8: 3 of 7 fit, then 0 of 7: 4 + 7 = 11, capped at 10.
    expect(t.read('recorded_skill_points')).toBe(10)
  })

  it('needs full energy', () => {
    const t = setup()
    expect(t.act.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('sparkle', 110)
    expect(t.act.ultimate!.canUse()).toBe(true)
  })

  it('gives Cipher to every ally for 3 turns, which adds to each Talent stack', () => {
    const t = setup({ sp: 5 })
    t.dps.skill!.use('2')
    expect(t.cond('dps').cipherBuff).toBe(false)
    t.battle.party.setEnergy('sparkle', 110)
    t.act.ultimate!.use()
    expect(t.cond('dps').cipherBuff).toBe(true)
    expect(t.own().characterConditionals).toMatchObject({ cipherBuff: true })
    expect(t.mods.get('sup', 'sparkle.cipher')).toMatchObject({ turnsLeft: 3, duration: { tick: 'turnEnd' } })
    expect(t.read('cipher_turns_left')).toBe(3)
  })
})

describe('Sparkle: Artificial Flower (B2) and Almanac (B1)', () => {
  it('3 points in one turn make the next Skill free, once', () => {
    const t = setup({ sp: 5 })
    t.turnStart('dps')
    t.dps.skill!.use('2')
    t.dps.skill!.use('1')
    expect(t.read('free_skill')).toBe(false)
    t.turnEnd('dps')
    expect(t.read('free_skill')).toBe(true)
    const sp = t.battle.skillPoints
    const stacks = t.read('figment_stacks')
    t.battle.spendSkillPoints(sp, 'sparkle')
    expect(t.act.skill!.canUse()).toBe(true)
    t.act.skill!.use('dps')
    expect(t.battle.skillPoints).toBe(0)
    expect(t.read('free_skill')).toBe(false)
    expect(stacks).toBe(3)
  })

  it('2 points, or points split over two turns, do not', () => {
    const t = setup({ sp: 5 })
    t.turnStart('dps')
    t.dps.skill!.use('2')
    t.turnEnd('dps')
    t.turnStart('sup')
    t.dps.skill!.use('1')
    t.turnEnd('sup')
    expect(t.read('free_skill')).toBe(false)
  })

  it('the count restarts at an ally turn start, and locked B2 never frees', () => {
    const t = setup({ sp: 5 })
    t.dps.skill!.use('2')
    t.turnStart('dps')
    t.dps.skill!.use('1')
    t.turnEnd('dps')
    expect(t.read('free_skill')).toBe(false)
    const locked = setup({ sp: 5, member: { levels: levels(0, (l) => { l.majorTraces[1] = false }) } })
    locked.dps.skill!.use('3')
    locked.turnEnd('dps')
    expect(locked.read('free_skill')).toBe(false)
  })

  it('1 energy when a holder of the boost consumes, once per consumption', () => {
    const t = setup({ sp: 5 })
    t.act.skill!.use('dps')
    const before = t.energy()
    t.dps.skill!.use('2')
    expect(t.energy()).toBe(before + 1)
    t.battle.member('sup').instance.actions.skill!.use('1')
    expect(t.energy()).toBe(before + 1)
  })
})

describe('Sparkle: eidolons', () => {
  it('E1: SPD +15% for 2 turns at battle start and on the Skill', () => {
    const t = setup({ eidolon: 1 })
    t.kit.onBattleStart!({ techniques: false })
    expect(t.battle.timeline.spd('sparkle')).toBeCloseTo(115, 9)
    expect(t.mods.get('sparkle', SPARKLE_E1_SPD)).toMatchObject({ turnsLeft: 2, duration: { tick: 'turnEnd' } })
    t.mods.remove('sparkle', SPARKLE_E1_SPD)
    t.act.skill!.use('dps')
    expect(t.battle.timeline.spd('sparkle')).toBeCloseTo(115, 9)
    expect(t.own().characterConditionals).toMatchObject({ e1SpdBuff: true })
    const e0 = setup()
    e0.kit.onBattleStart!({ techniques: false })
    expect(e0.battle.timeline.spd('sparkle')).toBe(100)
  })

  it('E6: the Skill reaches every other ally with Cipher, not Sparkle', () => {
    const t = setup({ eidolon: 6 })
    t.battle.party.setEnergy('sparkle', 110)
    t.act.ultimate!.use()
    expect(t.cond('dps').skillBuffs).toBe(false)
    t.act.skill!.use('dps')
    expect(t.cond('sup').skillBuffs).toBe(true)
    expect(t.mods.has('sparkle', SPARKLE_SKILL)).toBe(false)
  })

  it('E6: without Cipher it stays with the target, and the Ultimate spreads an existing boost', () => {
    const t = setup({ eidolon: 6 })
    t.act.skill!.use('dps')
    expect(t.cond('sup').skillBuffs).toBe(false)
    t.cd.value = 3
    t.battle.party.setEnergy('sparkle', 110)
    t.act.ultimate!.use()
    expect(t.cond('sup')).toMatchObject({ skillBuffs: true, teammateCDValue: 3 })
    expect(t.cond('dps').teammateCDValue).toBe(3)
    expect(t.mods.has('sparkle', SPARKLE_SKILL)).toBe(false)
  })

  it('E6 Ultimate with nobody holding the boost gives none', () => {
    const t = setup({ eidolon: 6 })
    t.battle.party.setEnergy('sparkle', 110)
    t.act.ultimate!.use()
    expect(t.cond('dps').skillBuffs).toBe(false)
  })

  it('below E6 the Skill stays on the target', () => {
    const t = setup({ eidolon: 5 })
    t.battle.party.setEnergy('sparkle', 110)
    t.act.ultimate!.use()
    t.act.skill!.use('dps')
    expect(t.cond('sup').skillBuffs).toBe(false)
  })
})

describe('Sparkle: technique, traces and levels', () => {
  it('the technique gives 3 SP and 20 energy only when techniques are on', () => {
    const on = setup({ sp: 1 })
    on.kit.onBattleStart!({ techniques: true })
    expect(on.battle.skillPoints).toBe(4)
    expect(on.energy()).toBe(20)
    const off = setup({ sp: 1 })
    off.kit.onBattleStart!({ techniques: false })
    expect(off.battle.skillPoints).toBe(1)
    expect(off.energy()).toBe(0)
  })

  it('Nocturne locked: no team ATK, and Fribbels\' RES PEN cancelled for holders', () => {
    const t = setup({ member: { levels: levels(0, (l) => { l.majorTraces[2] = false }) } })
    t.act.skill!.use('dps')
    expect(t.cond('dps').teamAtkBuff).toBe(false)
    expect(t.told('dps').injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'RES_PEN', value: -0.1 }))
    expect(setup().cond('dps').teamAtkBuff).toBe(true)
    const own = setup({ member: { levels: levels(0, (l) => { l.majorTraces[2] = false }) } })
    own.act.skill!.use('sparkle')
    expect(own.own().injectedBuffs!.some((b) => b.stat === 'RES_PEN')).toBe(false)
  })

  it('lower levels are injected as differences to Fribbels\' maximum', () => {
    const t = setup({ member: { levels: levels(0, (l) => { l.abilities.skill = 6; l.abilities.ult = 6; l.abilities.talent = 6 }) } })
    const table = loadLevelTable('1306', 1)!
    const at = (key: 'skill' | 'ult' | 'talent', id: string, level: number, i: number) => table.abilities[key]!.skills[id]!.levels[level - 1]![i]!
    const shareD = at('skill', '1130602', 6, 0) - at('skill', '1130602', 10, 0)
    const flatD = at('skill', '1130602', 6, 1) - at('skill', '1130602', 10, 1)
    const cipherD = at('ult', '1130603', 6, 2) - at('ult', '1130603', 10, 2)
    const figD = at('talent', '1130604', 6, 1) - at('talent', '1130604', 10, 1)
    expect(shareD).toBeLessThan(0)
    t.battle.party.setEnergy('sparkle', 110)
    t.act.ultimate!.use()
    t.act.skill!.use('dps')
    t.dps.skill!.use('1')
    const buffs = t.told('dps').injectedBuffs!
    expect(buffs.find((b) => b.stat === 'CRIT_DMG')!.value).toBeCloseTo(flatD + shareD * 2, 9)
    // 2 stacks: her Skill and the ally's.
    expect(buffs.find((b) => b.stat === 'VULNERABILITY')!.value).toBeCloseTo(2 * (figD + cipherD), 9)
    expect(t.told('sup').injectedBuffs!.find((b) => b.stat === 'CRIT_DMG')).toBeUndefined()
  })
})

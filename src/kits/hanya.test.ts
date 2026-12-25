import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { Hanya, HANYA_BURDEN, HANYA_TALENT, HANYA_TRACE_ATK, HANYA_ULT, hanyaScalings } from './hanya'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const kernel: DamageKernel = {
  actionDamage(request) {
    const dmg = (request.injectedBuffs ?? []).filter((b) => b.stat === 'DMG_PERCENT').reduce((t, b) => t + b.value, 0)
    const hit = [{ damage: 1000 * (1 + dmg), scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit }, ZERO_STATS)
  },
}

/** Basic: one enemy. Skill: no attack. Ultimate: every enemy. 'follow': a Follow-Up on the primary enemy. */
const ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => {
    const hit = (ability: string, shape: 'single' | 'aoe', target?: string) =>
      battle.attack({ attacker: self.key, ability, parts: [{ shape, scaling: 1, hit: 0, ...(target !== undefined && { target }) }] })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: (target) => battle.performAction(self.key, 'basic', 'basic', () => hit('BASIC', 'single', target)) },
        skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => {}) },
        ultimate: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => hit('ULT', 'aoe')) },
        follow: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'follow', 'followUp', () => hit('FUA', 'single')) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, kit: Kit, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key,
  kit,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: key === 'hanya' ? 160 : 100 },
  kernel: { unit: { characterId: kit === Hanya ? '1215' : 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  ...extra,
})

const levels = (e: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1215', 0)!
  const l = maxLevels(table, e)
  change(l)
  return new LevelView(table, l, e)
}

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  sp?: number
  member?: Partial<MemberSetup>
}

function setup(options: Options = {}) {
  const { eidolon = 0, sp = 3, member: over, ...rest } = options
  const members = [member('hanya', Hanya, { eidolon, ...over }), member('dps', ally), member('sup', ally)]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: 2,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: sp, techniques: false },
    kernel,
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const kit = battle.member('hanya').instance
  const act = kit.actions
  const dps = battle.member('dps').instance.actions
  const sup = battle.member('sup').instance.actions
  const told = (key: string) => kit.teammateState(battle.member(key), battle.primary)
  const cond = (key: string) => told(key).characterConditionals!
  const own = () => kit.attackerState(battle.primary)
  const read = (name: string) => kit.quantities![name]!()
  const mods = battle.timeline.modifiers
  const energy = () => battle.party.get('hanya').energy
  const enemies = battle.enemies.ids
  return { battle, dealt, kit, act, dps, sup, told, cond, own, read, mods, energy, enemies }
}

const other = (t: ReturnType<typeof setup>) => t.enemies.find((id) => id !== t.battle.primary)!

const dmgBuff = (state: { injectedBuffs?: { stat: string, value: number }[] }) =>
  state.injectedBuffs?.find((b) => b.stat === 'DMG_PERCENT')?.value ?? 0

describe('Hanya: numbers and Basic ATK', () => {
  it('by eidolon', () => {
    expect(hanyaScalings(0)).toEqual({ basic: 1, skill: 2.4, talentDmg: 0.3, ultAtk: 0.6, ultSpd: 0.2, ultTurns: 2 })
    expect(hanyaScalings(3)).toMatchObject({ basic: 1.1, skill: 2.64, talentDmg: 0.3 })
    expect(hanyaScalings(4)).toMatchObject({ ultTurns: 3, ultSpd: 0.2 })
    expect(hanyaScalings(5)).toMatchObject({ talentDmg: 0.33, ultAtk: 0.648, ultSpd: 0.21 })
  })

  it('Basic ATK: +1 SP, +20 energy, 100% and 30 toughness', () => {
    const t = setup({ sp: 1 })
    t.act.basic!.use()
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(20)
    expect(t.dealt[0]).toMatchObject({ scaling: 1, ability: 'BASIC' })
    expect(t.battle.enemies.toughness(t.battle.primary)).toBe(profile.toughness - 30)
  })

  it('Skill: -1 SP, +30 energy, 240% and 60 toughness, then Burden', () => {
    const t = setup()
    t.act.skill!.use()
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(30)
    expect(t.dealt[0]).toMatchObject({ scaling: 2.4, damage: 1000 * 2.4 })
    expect(t.battle.enemies.toughness(t.battle.primary)).toBe(profile.toughness - 60)
    expect(t.mods.get(t.battle.primary, HANYA_BURDEN)).toMatchObject({ debuff: true })
    expect(setup({ sp: 0 }).act.skill!.canUse()).toBe(false)
  })
})

describe('Hanya: Burden', () => {
  it('every 2 uses recover 1 SP, twice, then it goes; the applying Skill does not count', () => {
    const t = setup({ sp: 3 })
    t.act.skill!.use()
    expect(t.read('burden_uses')).toBe(0)
    t.dps.basic!.use()
    expect(t.battle.skillPoints).toBe(2)
    expect(t.read('burden_uses')).toBe(1)
    t.sup.ultimate!.use()
    expect(t.battle.skillPoints).toBe(3)
    expect(t.read('burden_recoveries_left')).toBe(1)
    t.dps.basic!.use()
    t.dps.basic!.use()
    expect(t.battle.skillPoints).toBe(4)
    expect(t.read('burden_active')).toBe(false)
    expect(t.mods.has(t.battle.primary, HANYA_BURDEN)).toBe(false)
    t.dps.basic!.use()
    t.dps.basic!.use()
    expect(t.battle.skillPoints).toBe(4)
  })

  it('her own Basic ATK counts', () => {
    const t = setup()
    t.act.skill!.use()
    t.act.basic!.use()
    expect(t.read('burden_uses')).toBe(1)
  })

  it('does not count follow-ups, actions that miss the enemy, or a Skill with no target enemy', () => {
    const t = setup()
    t.act.skill!.use()
    t.dps.follow!.use()
    t.dps.basic!.use(other(t))
    t.dps.skill!.use()
    expect(t.read('burden_uses')).toBe(0)
    expect(t.mods.has('dps', HANYA_TALENT)).toBe(false)
  })

  it('a second Skill on it starts a fresh Burden', () => {
    const t = setup({ sp: 3 })
    t.act.skill!.use()
    t.dps.basic!.use()
    t.act.skill!.use()
    expect(t.read('burden_uses')).toBe(0)
    expect(t.read('burden_recoveries_left')).toBe(2)
    expect(t.battle.skillPoints).toBe(1)
    t.dps.basic!.use()
    expect(t.battle.skillPoints).toBe(1)
    t.dps.basic!.use()
    expect(t.battle.skillPoints).toBe(2)
  })

  it('leaves with her', () => {
    const t = setup()
    t.act.skill!.use()
    t.battle.timeline.bus.emit('unitDowned', { unit: 'hanya', at: 0 })
    expect(t.read('burden_active')).toBe(false)
    expect(t.mods.has(t.battle.primary, HANYA_BURDEN)).toBe(false)
  })

  it('Scrivener: the triggering ally gets ATK for 1 turn; Reanimated: she gets 2 energy', () => {
    const t = setup()
    t.act.skill!.use()
    const before = t.energy()
    t.dps.basic!.use()
    expect(t.mods.has('dps', HANYA_TRACE_ATK)).toBe(false)
    t.sup.basic!.use()
    expect(t.mods.get('sup', HANYA_TRACE_ATK)).toMatchObject({ turnsLeft: 1, duration: { tick: 'turnEnd' } })
    expect(t.cond('sup').burdenAtkBuff).toBe(true)
    expect(t.cond('dps').burdenAtkBuff).toBe(false)
    expect(t.energy()).toBe(before + 2)
  })

  it('locked traces: no ATK and no energy', () => {
    const t = setup({ member: { levels: levels(0, (l) => { l.majorTraces[0] = false; l.majorTraces[2] = false }) } })
    t.act.skill!.use()
    const before = t.energy()
    t.dps.basic!.use()
    t.dps.basic!.use()
    expect(t.mods.has('dps', HANYA_TRACE_ATK)).toBe(false)
    expect(t.energy()).toBe(before)
  })
})

describe('Hanya: Talent', () => {
  it('an ally attacking the Burdened enemy gets 30% for 2 of its turns, that attack included', () => {
    const t = setup()
    t.act.skill!.use()
    t.dps.basic!.use()
    expect(t.dealt.at(-1)!.damage).toBeCloseTo(1300, 9)
    expect(t.mods.get('dps', HANYA_TALENT)).toMatchObject({ turnsLeft: 2, duration: { tick: 'turnEnd' } })
    expect(dmgBuff(t.told('dps'))).toBeCloseTo(0.3, 9)
    expect(t.cond('dps').targetBurdenActive).toBe(false)
    // A Follow-Up gets it from the buff already held.
    t.dps.follow!.use()
    expect(t.dealt.at(-1)!.damage).toBeCloseTo(1300, 9)
  })

  it('not on the Skill that first applies Burden, but on a Skill on an enemy that has it', () => {
    const t = setup({ sp: 3 })
    t.act.skill!.use()
    expect(t.dealt[0]!.damage).toBeCloseTo(2400, 9)
    expect(t.mods.has('hanya', HANYA_TALENT)).toBe(false)
    t.act.skill!.use()
    expect(t.dealt[1]!.damage).toBeCloseTo(2400 * 1.3, 9)
    expect(dmgBuff(t.own())).toBeCloseTo(0.3, 9)
  })

  it('an attack that misses the Burdened enemy gives no buff afterwards', () => {
    const t = setup()
    t.act.skill!.use()
    t.dps.basic!.use(other(t))
    expect(t.mods.has('dps', HANYA_TALENT)).toBe(false)
    expect(dmgBuff(t.told('dps'))).toBe(0)
  })

  it('E5 33%, E6 +10%, and lower levels', () => {
    const run = (e: number, over: Partial<MemberSetup> = {}) => {
      const t = setup({ eidolon: e, member: over })
      t.act.skill!.use()
      t.dps.basic!.use()
      return dmgBuff(t.told('dps'))
    }
    expect(run(5)).toBeCloseTo(0.33, 9)
    expect(run(6)).toBeCloseTo(0.43, 9)
    const table = loadLevelTable('1215', 0)!
    const at6 = table.abilities.talent!.skills['121504']!.levels[5]![0]!
    expect(run(0, { levels: levels(0, (l) => { l.abilities.talent = 6 }) })).toBeCloseTo(at6, 9)
  })
})

describe('Hanya: Ultimate', () => {
  const ult = (t: ReturnType<typeof setup>, target = 'dps') => {
    t.battle.party.setEnergy('hanya', 140)
    t.act.ultimate!.use(target)
  }

  it('needs 140 energy and a living ally; leaves 5', () => {
    const t = setup()
    expect(t.act.ultimate!.canUse()).toBe(false)
    expect(() => t.act.ultimate!.use()).toThrow(/target/)
    expect(() => t.act.ultimate!.use('nobody')).toThrow(/not an ally/)
    ult(t)
    expect(t.energy()).toBe(5)
  })

  it('SPD 20% of hers and ATK for 2 turns, with the SPD read at the cast', () => {
    const t = setup()
    ult(t)
    expect(t.battle.timeline.spd('dps')).toBeCloseTo(132, 9)
    expect(t.mods.get('dps', HANYA_ULT)).toMatchObject({ turnsLeft: 2, duration: { tick: 'turnEnd' } })
    t.mods.apply({ id: 'later', target: 'hanya', source: 'hanya', spdFlat: 50 })
    expect(t.cond('dps')).toMatchObject({ ultBuff: true, teammateSPDValue: 160 })
    expect(t.cond('sup')).toMatchObject({ ultBuff: false, teammateSPDValue: 0 })
    expect(t.battle.timeline.spd('dps')).toBeCloseTo(132, 9)
  })

  it('E4: 3 turns; E5: 21%', () => {
    const t = setup({ eidolon: 5 })
    ult(t)
    expect(t.mods.get('dps', HANYA_ULT)!.turnsLeft).toBe(3)
    expect(t.battle.timeline.spd('dps')).toBeCloseTo(100 + 0.21 * 160, 9)
  })

  it('on herself: injected, and a recast does not stack her own SPD', () => {
    const t = setup()
    ult(t, 'hanya')
    expect(t.battle.timeline.spd('hanya')).toBeCloseTo(192, 9)
    ult(t, 'hanya')
    expect(t.battle.timeline.spd('hanya')).toBeCloseTo(192, 9)
    expect(t.own().characterConditionals).toMatchObject({ ultBuff: false })
    expect(t.own().injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'ATK_PERCENT', value: 0.6 }))
    expect(t.own().injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'SPD', value: 32 }))
  })

  it('lower Ultimate level: the differences to Fribbels\' maximum', () => {
    const t = setup({ member: { levels: levels(0, (l) => { l.abilities.ult = 6 }) } })
    const table = loadLevelTable('1215', 0)!
    const p = table.abilities.ult!.skills['121503']!.levels
    ult(t)
    const buffs = t.told('dps').injectedBuffs!
    expect(buffs.find((b) => b.stat === 'ATK_PERCENT')!.value).toBeCloseTo(p[5]![0]! - p[9]![0]!, 9)
    expect(buffs.find((b) => b.stat === 'SPD')!.value).toBeCloseTo((p[5]![2]! - p[9]![2]!) * 160, 9)
    expect(t.battle.timeline.spd('dps')).toBeCloseTo(100 + p[5]![2]! * 160, 9)
  })
})

describe('Hanya: E2 and technique', () => {
  it('E2: SPD +20% for 1 turn after the Skill', () => {
    const t = setup({ eidolon: 2 })
    t.act.skill!.use()
    expect(t.battle.timeline.spd('hanya')).toBeCloseTo(192, 9)
    expect(t.mods.get('hanya', 'hanya.e2_spd')).toMatchObject({ turnsLeft: 1 })
    expect(t.own().characterConditionals).toMatchObject({ e2SkillSpdBuff: true })
    const e0 = setup()
    e0.act.skill!.use()
    expect(e0.battle.timeline.spd('hanya')).toBe(160)
  })

  it('technique: Burden on the primary enemy at the start, nothing when off', () => {
    const one = setup({ enemyCount: 1 })
    one.kit.onBattleStart!({ techniques: true })
    expect(one.read('burden_active')).toBe(true)
    expect(one.dealt).toHaveLength(0)
    const three = setup()
    three.kit.onBattleStart!({ techniques: true })
    expect(three.read('burden_active')).toBe(true)
    const off = setup()
    off.kit.onBattleStart!({ techniques: false })
    expect(off.read('burden_active')).toBe(false)
  })
})

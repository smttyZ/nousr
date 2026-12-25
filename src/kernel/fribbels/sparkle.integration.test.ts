import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { EarthlyEscapade } from '../../equipment/earthlyEscapade'
import { Acheron } from '../../kits/acheron'
import { Sparkle } from '../../kits/sparkle'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Sparkle (Nova Flare, 1306b1) through the real kernel:
 * - her Basic ATK is Fribbels' BASIC hit 0 (E0 and E3);
 * - what she and Earthly Escapade give a teammate reaches its price with the live values: the request the battle really sends
 *   is compared with the same request with her switches all off plus the text's numbers as injected buffs.
 */

const acheronBuild: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10, [Stats.CR]: 8, [Stats.CD]: 8 },
}
const sparkleBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.CD]: 12, [Stats.SPD]: 8, [Stats.RES]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const SPARKLE_KERNEL = '1306b1'

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

class Spy implements DamageKernel {
  calls: DamageRequest[] = []
  constructor(private readonly inner: DamageKernel) {}
  actionDamage(request: DamageRequest): DamageResult {
    this.calls.push(request)
    return this.inner.actionDamage(request)
  }
  last(characterId: string): DamageRequest {
    const found = [...this.calls].reverse().find((r) => r.attacker.characterId === characterId)
    if (!found) throw new Error(`no request for ${characterId}`)
    return found
  }
}

const sparkle = (eidolon: number, levels?: MemberSetup['levels']): MemberSetup => ({
  key: 'sparkle',
  kit: Sparkle,
  eidolon,
  affinitiveEidolon: false,
  ...(levels !== undefined && { levels }),
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 101 },
  kernel: { unit: { characterId: SPARKLE_KERNEL, lightConeId: '23021', eidolon, superimposition: 1 }, build: sparkleBuild },
  equipment: { lightCone: EarthlyEscapade, sets: [] },
})
const acheron = (): MemberSetup => ({
  key: 'acheron',
  kit: Acheron,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 101 },
  kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: acheronBuild },
})

function setup(eidolon: number, levels?: MemberSetup['levels']) {
  const spy = new Spy(kernel)
  const members = [sparkle(eidolon, levels), acheron()]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 2,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: spy,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  return { battle, spy, dealt, members, act: battle.member('sparkle').instance.actions }
}

/** E0 with Skill, Ultimate and Talent at level 6 and trace B3 locked. */
function lowLevels() {
  const table = loadLevelTable('1306', 1)!
  const levels = maxLevels(table, 0)
  levels.abilities.skill = 6
  levels.abilities.ult = 6
  levels.abilities.talent = 6
  levels.majorTraces[2] = false
  return new LevelView(table, levels, 0)
}

const sum = (dealt: EngineEvents['damageDealt'][], attacker: string) =>
  dealt.filter((d) => d.ability === 'BASIC' && d.attacker === attacker).reduce((total, d) => total + d.damage, 0)

const OFF = { skillBuffs: false, teammateCDValue: 0, cipherBuff: false, talentStacks: 0, teamAtkBuff: false, e2DefPen: false }

/** The request with Sparkle's and Earthly Escapade's teammate switches fully off. */
function withSparkleOff(request: DamageRequest): DamageRequest {
  return {
    ...request,
    teammates: request.teammates.map((t) =>
      t.characterId === SPARKLE_KERNEL ? { ...t, characterConditionals: { ...OFF }, lightConeConditionals: { maskActive: false } } : t),
    injectedBuffs: (request.injectedBuffs ?? []).filter((b) => !(b.label ?? '').startsWith('Sparkle')),
  }
}
const sparkleIn = (request: DamageRequest) => request.teammates.find((t) => t.characterId === SPARKLE_KERNEL)!

/** The numbers of the in-game text, by the level each eidolon gives. */
const textNumbers = (eidolon: number) => ({
  share: (eidolon >= 3 ? 0.264 : 0.24) + (eidolon >= 6 ? 0.3 : 0),
  flat: eidolon >= 3 ? 0.486 : 0.45,
  cipher: eidolon >= 5 ? 0.0648 : 0.06,
  figment: eidolon >= 5 ? 0.044 : 0.04,
})

interface TextState {
  eidolon: number
  numbers: ReturnType<typeof textNumbers>
  boost: boolean
  sparkleCd: number
  stacks: number
  cipher: boolean
  trace3: boolean
  mask: boolean
}

function textBuffs(s: TextState): InjectedBuff[] {
  const team = (stat: InjectedBuff['stat'], value: number): InjectedBuff => ({ stat, value, target: 'team', label: 'text' })
  const buffs: InjectedBuff[] = []
  if (s.boost) buffs.push(team('CRIT_DMG', s.numbers.share * s.sparkleCd + s.numbers.flat))
  if (s.stacks > 0) buffs.push(team('VULNERABILITY', s.stacks * (s.numbers.figment + (s.cipher ? s.numbers.cipher : 0))))
  if (s.boost && s.trace3) buffs.push(team('RES_PEN', 0.1))
  if (s.trace3) buffs.push(team('ATK_PERCENT', 0.45))
  if (s.cipher && s.eidolon >= 1) buffs.push(team('ATK_PERCENT', 0.4))
  if (s.stacks > 0 && s.eidolon >= 2) buffs.push(team('DEF_PEN', 0.1 * s.stacks))
  // Earthly Escapade at superimposition 1, while the mask is on.
  if (s.mask) buffs.push(team('CRIT_RATE', 0.1), team('CRIT_DMG', 0.28))
  return buffs
}

/** Skill on Acheron `skills` times, then the Ultimate if asked, then Acheron's Basic ATK is priced. */
function scenario(eidolon: number, options: { skills?: number, ultimate?: boolean, levels?: MemberSetup['levels'] } = {}) {
  const s = setup(eidolon, options.levels)
  const sparkleCd = kernel.actionDamage({
    attacker: { ...s.members[0]!.kernel.unit },
    teammates: [],
    build: sparkleBuild,
    enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
  }).stats.CD
  expect(s.battle.combatStats('sparkle').CD, "the CRIT DMG the kit reads is the kernel's for her").toBeCloseTo(sparkleCd, 9)
  for (let i = 0; i < (options.skills ?? 1); i++) s.act.skill!.use('acheron')
  if (options.ultimate) {
    s.battle.party.setEnergy('sparkle', 110)
    s.act.ultimate!.use()
  }
  s.spy.calls.length = 0
  s.battle.member('acheron').instance.actions.basic!.use()
  return { ...s, request: s.spy.last('1308'), sparkleCd }
}

/** The battle's price equals the text's, and is what the battle dealt. */
function expectText(s: ReturnType<typeof scenario>, state: TextState) {
  const live = kernel.actionDamage(s.request)
  expect(sum(s.dealt, 'acheron')).toBeCloseTo(live.damage.BASIC!, 6)
  const text = kernel.actionDamage({
    ...withSparkleOff(s.request),
    injectedBuffs: [...(withSparkleOff(s.request).injectedBuffs ?? []), ...textBuffs(state)],
  })
  expect(live.damage.BASIC! / text.damage.BASIC!).toBeCloseTo(1, 9)
  const off = kernel.actionDamage(withSparkleOff(s.request))
  expect(live.damage.BASIC!).toBeGreaterThan(off.damage.BASIC! * 1.2)
}

describe("Sparkle's own hit, priced as Fribbels prices it", () => {
  it('Basic ATK equals the kernel number for the same state at E0 and E3', () => {
    for (const eidolon of [0, 3]) {
      const s = setup(eidolon)
      s.act.basic!.use()
      const request = s.spy.last(SPARKLE_KERNEL)
      expect(request.attacker.characterId).toBe(SPARKLE_KERNEL)
      const priced = kernel.actionDamage(request)
      expect(sum(s.dealt, 'sparkle'), `E${eidolon}`).toBeCloseTo(priced.damage.BASIC!, 6)
      expect(priced.hits.BASIC).toHaveLength(1)
      expect(priced.hits.BASIC![0]!.scaling).toBeCloseTo(eidolon >= 3 ? 1.1 : 1.0, 12)
    }
  })
})

describe('what she gives a teammate reaches the price, live', () => {
  for (const eidolon of [0, 1, 2, 3, 5, 6]) {
    it(`E${eidolon}: Skill, Figment, Cipher, the trace ATK and RES PEN, and the mask`, () => {
      const s = scenario(eidolon, { skills: 2, ultimate: true })
      const c = sparkleIn(s.request).characterConditionals!
      expect(c).toMatchObject({ skillBuffs: true, cipherBuff: true, talentStacks: 2, teamAtkBuff: true, e2DefPen: eidolon >= 2 })
      expect(c.teammateCDValue).toBeCloseTo(s.sparkleCd, 9)
      expect(sparkleIn(s.request).lightConeConditionals).toEqual({ maskActive: true })
      expectText(s, { eidolon, numbers: textNumbers(eidolon), boost: true, sparkleCd: s.sparkleCd, stacks: 2, cipher: true, trace3: true, mask: true })
    })
  }

  it('without the Ultimate there is no Cipher: Figment at its base value, one stack per point', () => {
    const s = scenario(1, { skills: 3 })
    expect(sparkleIn(s.request).characterConditionals).toMatchObject({ cipherBuff: false, talentStacks: 3 })
    expectText(s, { eidolon: 1, numbers: textNumbers(1), boost: true, sparkleCd: s.sparkleCd, stacks: 3, cipher: false, trace3: true, mask: true })
  })

  it('lower ability levels and trace B3 locked: the level numbers, no team ATK and no RES PEN', () => {
    const s = scenario(0, { skills: 2, ultimate: true, levels: lowLevels() })
    // Level 6 lines of data/levels/1306_v1.json.
    const numbers = { share: 0.18, flat: 0.36, cipher: 0.048, figment: 0.03 }
    expectText(s, { eidolon: 0, numbers, boost: true, sparkleCd: s.sparkleCd, stacks: 2, cipher: true, trace3: false, mask: true })
  })
})

describe('the standard build', () => {
  it('loads and resolves with her real basic SPD at its target', () => {
    const file = loadStandardBuild('1306', 1)
    const unit = { characterId: SPARKLE_KERNEL, lightConeId: '23021', eidolon: 0, superimposition: 1 }
    const { report } = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit, b).SPD })
    expect(report.spd!.missedBy).toBeUndefined()
    expect(report.spd!.outOfCombat).toBeGreaterThanOrEqual(133.34)
    expect(Object.values(report.distributed).reduce((a, b) => a + b, 0)).toBe(24)
  })
})

import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { DanceDanceDance } from '../../equipment/danceDanceDance'
import { Acheron } from '../../kits/acheron'
import { Hanya } from '../../kits/hanya'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageKernel, DamageRequest, DamageResult, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Hanya (1215) through the real kernel:
 * - her Basic ATK and Skill are Fribbels' BASIC and SKILL hit 0 (E0 and E3);
 * - what she gives a teammate (Ultimate, Talent, Scrivener) reaches its price with the live values: the request the battle
 *   really sends is compared with the same request with her switches all off plus the text's numbers as injected buffs.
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
const hanyaBuild: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.HP_P,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.ERR,
  substatRolls: { [Stats.SPD]: 8, [Stats.RES]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const HANYA_KERNEL = '1215'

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

const hanya = (eidolon: number): MemberSetup => ({
  key: 'hanya',
  kit: Hanya,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 110 },
  kernel: { unit: { characterId: HANYA_KERNEL, lightConeId: '21018', eidolon, superimposition: 5 }, build: hanyaBuild },
  equipment: { lightCone: DanceDanceDance, sets: [] },
})
const acheron = (): MemberSetup => ({
  key: 'acheron',
  kit: Acheron,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 101 },
  kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: acheronBuild },
})

const setup = (eidolon: number) => setupWith(hanya(eidolon))

function setupWith(first: MemberSetup) {
  const spy = new Spy(kernel)
  // As a run does it: the timeline's SPD is the sheet's (basic stats), split at the base SPD.
  const spdFlat = kernel.basicStats(first.kernel.unit, hanyaBuild).SPD - first.stats.baseSpd
  const members = [{ ...first, stats: { ...first.stats, spdFlat } }, acheron()]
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
  return { battle, spy, dealt, members, act: battle.member('hanya').instance.actions }
}

const sum = (dealt: EngineEvents['damageDealt'][], attacker: string, ability: string) =>
  dealt.filter((d) => d.ability === ability && d.attacker === attacker).reduce((total, d) => total + d.damage, 0)

const OFF = { ultBuff: false, teammateSPDValue: 0, targetBurdenActive: false, burdenAtkBuff: false }

function withHanyaOff(request: DamageRequest): DamageRequest {
  return {
    ...request,
    teammates: request.teammates.map((t) => (t.characterId === HANYA_KERNEL ? { ...t, characterConditionals: { ...OFF } } : t)),
    injectedBuffs: (request.injectedBuffs ?? []).filter((b) => !(b.label ?? '').startsWith('Hanya')),
  }
}
const withBuffs = (request: DamageRequest, buffs: InjectedBuff[]): DamageRequest => ({
  ...request,
  injectedBuffs: [...(request.injectedBuffs ?? []), ...buffs],
})
const hanyaIn = (request: DamageRequest) => request.teammates.find((t) => t.characterId === HANYA_KERNEL)!

const sheetSpd = (member: MemberSetup) => kernel.basicStats(member.kernel.unit, hanyaBuild).SPD

describe("Hanya's own hits, priced as Fribbels prices them", () => {
  it('Basic ATK and Skill equal the kernel number for the same state at E0 and E3', () => {
    for (const eidolon of [0, 3]) {
      for (const [use, ability, scaling] of [['basic', 'BASIC', eidolon >= 3 ? 1.1 : 1.0], ['skill', 'SKILL', eidolon >= 3 ? 2.64 : 2.4]] as const) {
        const s = setup(eidolon)
        s.act[use]!.use()
        const priced = kernel.actionDamage(s.spy.last(HANYA_KERNEL))
        expect(sum(s.dealt, 'hanya', ability), `E${eidolon} ${ability}`).toBeCloseTo(priced.damage[ability]!, 6)
        expect(priced.hits[ability]![0]!.scaling).toBeCloseTo(scaling, 12)
      }
    }
  })

  it('her own Ultimate: the text ATK and SPD on top of her sheet, and the Talent on a Burdened enemy', () => {
    const s = setup(0)
    s.act.skill!.use()
    s.battle.party.setEnergy('hanya', 140)
    const before = s.battle.combatStats('hanya')
    s.act.ultimate!.use('hanya')
    s.spy.calls.length = 0
    s.act.basic!.use()
    const request = s.spy.last(HANYA_KERNEL)
    const live = kernel.actionDamage(request)
    const spd = sheetSpd(s.members[0]!)
    expect(live.stats.SPD).toBeCloseTo(before.SPD + 0.2 * spd, 6)
    const text = kernel.actionDamage(withBuffs(withHanyaOff(request), [
      { stat: 'DMG_PERCENT', value: 0.3, target: 'self' },
      { stat: 'ATK_PERCENT', value: 0.6, target: 'self' },
    ]))
    expect(live.damage.BASIC! / text.damage.BASIC!).toBeCloseTo(1, 9)
    expect(live.damage.BASIC!).toBeGreaterThan(kernel.actionDamage(withHanyaOff(request)).damage.BASIC! * 1.3)
  })
})

describe('what she gives a teammate reaches the price, live', () => {
  for (const eidolon of [0, 2, 3, 5, 6]) {
    it(`E${eidolon}: the Ultimate's ATK and SPD, the Talent and Scrivener`, () => {
      const s = setup(eidolon)
      s.act.skill!.use()
      s.battle.party.setEnergy('hanya', 140)
      const hanyaSpd = s.battle.timeline.spd('hanya')
      // E2: +20% of her base SPD after the Skill.
      expect(hanyaSpd, "the SPD read is her sheet's plus E2").toBeCloseTo(sheetSpd(s.members[0]!) + (eidolon >= 2 ? 0.2 * 110 : 0), 6)
      s.act.ultimate!.use('acheron')
      const basic = () => s.battle.member('acheron').instance.actions.basic!.use()
      basic()
      basic() // the second action recovers a point and gives Scrivener's ATK
      s.spy.calls.length = 0
      s.dealt.length = 0
      basic()
      const request = s.spy.last('1308')
      expect(hanyaIn(request).characterConditionals).toMatchObject({ ultBuff: true, burdenAtkBuff: true, targetBurdenActive: false })
      expect(hanyaIn(request).characterConditionals!.teammateSPDValue).toBeCloseTo(hanyaSpd, 9)
      const live = kernel.actionDamage(request)
      expect(sum(s.dealt, 'acheron', 'BASIC')).toBeCloseTo(live.damage.BASIC!, 6)

      const atk = eidolon >= 5 ? 0.648 : 0.6
      const spdShare = eidolon >= 5 ? 0.21 : 0.2
      const talent = (eidolon >= 5 ? 0.33 : 0.3) + (eidolon >= 6 ? 0.1 : 0)
      const off = kernel.actionDamage(withHanyaOff(request))
      const text = kernel.actionDamage(withBuffs(withHanyaOff(request), [
        { stat: 'DMG_PERCENT', value: talent, target: 'team' },
        { stat: 'ATK_PERCENT', value: atk + 0.1, target: 'team' },
        { stat: 'SPD', value: spdShare * hanyaSpd, target: 'team' },
      ]))
      expect(live.damage.BASIC! / text.damage.BASIC!).toBeCloseTo(1, 9)
      expect(live.stats.SPD).toBeCloseTo(text.stats.SPD, 6)
      expect(live.stats.SPD).toBeCloseTo(off.stats.SPD + spdShare * hanyaSpd, 6)
      expect(live.damage.BASIC!).toBeGreaterThan(off.damage.BASIC! * 1.3)
    })
  }

  it('lower Ultimate and Talent levels reach the price as the level numbers', () => {
    const table = loadLevelTable('1215', 0)!
    const levels = maxLevels(table, 0)
    levels.abilities.ult = 6
    levels.abilities.talent = 6
    const low = setupWith({ ...hanya(0), levels: new LevelView(table, levels, 0) })
    low.act.skill!.use()
    low.battle.party.setEnergy('hanya', 140)
    const hanyaSpd = low.battle.timeline.spd('hanya')
    low.act.ultimate!.use('acheron')
    low.spy.calls.length = 0
    low.battle.member('acheron').instance.actions.basic!.use()
    const request = low.spy.last('1308')
    const live = kernel.actionDamage(request)
    // Level 6 lines of data/levels/1215.json: ATK 48%, SPD 17.5%, Talent 22.5%.
    const text = kernel.actionDamage(withBuffs(withHanyaOff(request), [
      { stat: 'DMG_PERCENT', value: 0.225, target: 'team' },
      { stat: 'ATK_PERCENT', value: 0.48, target: 'team' },
      { stat: 'SPD', value: 0.175 * hanyaSpd, target: 'team' },
    ]))
    expect(live.damage.BASIC! / text.damage.BASIC!).toBeCloseTo(1, 9)
    expect(live.stats.SPD).toBeCloseTo(text.stats.SPD, 6)
  })
})

describe('the standard build', () => {
  it('loads and resolves with 10 SPD rolls', () => {
    const file = loadStandardBuild('1215', 0)
    const unit = { characterId: HANYA_KERNEL, lightConeId: '21018', eidolon: 0, superimposition: 5 }
    const { report } = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit, b).SPD })
    expect(report.distributed.SPD).toBe(10)
    expect(Object.values(report.distributed).reduce((a, b) => a + b, 0)).toBe(24)
    // 110 base + 9 from traces + Messenger 6% + SPD boots + (10 + 2 fixed) rolls of 2.3.
    const resolved = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit, b).SPD })
    expect(kernel.basicStats(unit, resolved.build).SPD).toBeCloseTo(110 + 9 + 6.6 + 25.032 + 12 * 2.3, 2)
  })
})

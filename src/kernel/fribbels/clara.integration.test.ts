import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ChampionOfStreetwiseBoxing } from '../../equipment/championOfStreetwiseBoxing'
import { DuranDynastyOfRunningWolves } from '../../equipment/duranDynastyOfRunningWolves'
import { SomethingIrreplaceable } from '../../equipment/somethingIrreplaceable'
import { Clara, claraScalings } from '../../kits/clara'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Clara through the real kernel: what NouSR deals is what Fribbels prices for the state the text gives. */
const build: KernelBuild = {
  relicSet1: Sets.ChampionOfStreetwiseBoxing,
  relicSet2: Sets.ChampionOfStreetwiseBoxing,
  ornamentSet: Sets.DuranDynastyOfRunningWolves,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Physical_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CD]: 12, [Stats.CR]: 10, [Stats.ATK_P]: 2 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1107', lightConeId: '23002', eidolon, superimposition: 1 })

interface State {
  ult?: boolean
  stacks: number
  merits: number
  /** Something Irreplaceable's DMG buff (after she was hit). */
  buffed?: boolean
}

const request = (eidolon: number, s: State): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: { ultBuff: s.ult ?? false, talentEnemyMarked: false, e2UltAtkBuff: s.ult ?? false, e4DmgReductionBuff: true },
    lightConeConditionals: { dmgBuff: s.buffed ?? false },
  },
  teammates: [],
  build,
  setConditionals: { [Sets.ChampionOfStreetwiseBoxing]: s.stacks, [Sets.DuranDynastyOfRunningWolves]: s.merits },
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!

function battleOf(eidolon: number) {
  const clara: MemberSetup = {
    key: 'cl',
    kit: Clara,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
    kernel: { unit: unit(eidolon), build },
    equipment: { lightCone: SomethingIrreplaceable, sets: [{ module: ChampionOfStreetwiseBoxing, pieces: 4 }, { module: DuranDynastyOfRunningWolves, pieces: 2 }] },
  }
  const battle = new Battle({ members: [clara], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.member('cl').instance.onBattleStart!({ techniques: false })
  const measure = (run: () => void) => {
    const before = dealt.length
    run()
    return dealt.slice(before).filter((d) => d.ability !== 'BREAK').reduce((sum, d) => sum + d.damage, 0)
  }
  const use = (name: string) => measure(() => battle.member('cl').instance.actions[name]!.use())
  const attacked = () =>
    measure(() => {
      battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack: 'strike' } as never)
      battle.timeline.bus.emit('allyHit', { unit: 'cl', enemy: 'enemy1', attack: 'strike', hits: 1, damage: 0 })
    })
  const ult = () => {
    battle.party.setEnergy('cl', 110)
    return use('ultimate')
  }
  return { battle, use, attacked, ult }
}

describe('Clara through the real kernel', () => {
  for (const eidolon of [0, 1, 3, 5, 6]) {
    it(`E${eidolon}: Basic, Counter, Skill on a Marked enemy and Enhanced Counter`, () => {
      const t = battleOf(eidolon)
      const s = claraScalings(eidolon)
      expect(t.use('basic')).toBeCloseTo(hit(request(eidolon, { stacks: 0, merits: 0 }), 'BASIC').damage, 6)
      // One stack from the Basic, one from being hit; the Counter counts itself for one Merit.
      expect(t.attacked()).toBeCloseTo(hit(request(eidolon, { stacks: 2, merits: 1, buffed: true }), 'FUA').damage, 6)
      // Skill: the hit on everyone, and again on the Marked enemy.
      const skill = hit(request(eidolon, { stacks: 3, merits: 1, buffed: true }), 'SKILL')
      expect(skill.scaling).toBeCloseTo(s.skill, 12)
      expect(t.use('skill')).toBeCloseTo(2 * skill.damage, 6)
      t.ult()
      const enhanced = hit(request(eidolon, { ult: true, stacks: 5, merits: 2, buffed: true }), 'FUA')
      expect(enhanced.scaling).toBeCloseTo(s.counter + s.enhancedBonus, 12)
      expect(t.attacked()).toBeCloseTo(enhanced.damage, 6)
    })
  }

  it('the draft standard build loads, resolves and prices', () => {
    const file = loadStandardBuild('1107', 0)
    expect(file.relicSets).toMatchObject({ fourPiece: { setId: '105' } })
    expect(file.ornamentSet.setId).toBe('315')
    const standard = resolveStandardBuild(file).build
    expect(kernel.actionDamage({ ...request(0, { stacks: 0, merits: 0 }), build: standard }).hits.FUA![0]!.damage).toBeGreaterThan(0)
  })
})

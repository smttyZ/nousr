import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { DanceAtSunset } from '../../equipment/danceAtSunset'
import { DuranDynastyOfRunningWolves } from '../../equipment/duranDynastyOfRunningWolves'
import { TheWindSoaringValorous } from '../../equipment/windSoaringValorous'
import { Yunli, yunliScalings } from '../../kits/yunli'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Yunli through the real kernel: what NouSR deals is what Fribbels prices for the state the text gives. */
const build: KernelBuild = {
  relicSet1: Sets.TheWindSoaringValorous,
  relicSet2: Sets.TheWindSoaringValorous,
  ornamentSet: Sets.DuranDynastyOfRunningWolves,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Physical_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CD]: 12, [Stats.CR]: 10, [Stats.ATK_P]: 2 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1221', lightConeId: '23030', eidolon, superimposition: 1 })

interface State {
  blockActive: boolean
  /** Fribbels' own switches: its Cull is one hit of 220% + hits x 72%. */
  cullHits?: number
  atk?: number
  firedance?: number
  valorous?: boolean
  merits?: number
}

const request = (eidolon: number, s: State): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      blockActive: s.blockActive,
      ultCull: true,
      ultCullHits: s.cullHits ?? 0,
      counterAtkBuff: false,
      e1UltBuff: true,
      e2DefShred: true,
      e4ResBuff: false,
      e6Buffs: true,
    },
    lightConeConditionals: { fuaDmgStacks: s.firedance ?? 0 },
  },
  teammates: [],
  build,
  setConditionals: { [Sets.TheWindSoaringValorous]: s.valorous ?? false, [Sets.DuranDynastyOfRunningWolves]: s.merits ?? 0 },
  ...(s.atk && { injectedBuffs: [{ stat: 'ATK_PERCENT' as const, value: s.atk, target: 'self' as const }] }),
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!

function battleOf(eidolon: number) {
  const yu: MemberSetup = {
    key: 'yu',
    kit: Yunli,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 94 },
    kernel: { unit: unit(eidolon), build },
    equipment: { lightCone: DanceAtSunset, sets: [{ module: TheWindSoaringValorous, pieces: 4 }, { module: DuranDynastyOfRunningWolves, pieces: 2 }] },
  }
  const battle = new Battle({ members: [yu], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.member('yu').instance.onBattleStart!({ techniques: false })
  const measure = (run: () => void) => {
    const before = dealt.length
    run()
    return dealt.slice(before).reduce((sum, d) => sum + d.damage, 0)
  }
  const use = (name: string) => measure(() => battle.member('yu').instance.actions[name]!.use())
  const attacked = () => measure(() => battle.timeline.bus.emit('allyHit', { unit: 'yu', enemy: 'enemy1', attack: 'strike', hits: 1, damage: 0 }))
  const ult = () => {
    battle.party.setEnergy('yu', 240)
    return use('ultimate')
  }
  return { battle, use, attacked, ult }
}

describe('Yunli: Fribbels has the multiples the kit states', () => {
  for (const eidolon of [0, 1, 3, 5, 6]) {
    it(`E${eidolon}`, () => {
      const s = yunliScalings(eidolon)
      expect(hit(request(eidolon, { blockActive: false }), 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(request(eidolon, { blockActive: false }), 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(request(eidolon, { blockActive: false }), 'FUA').scaling).toBeCloseTo(s.counter, 12)
      expect(hit(request(eidolon, { blockActive: true }), 'FUA').scaling).toBeCloseTo(s.intuit, 12)
      expect(hit(request(eidolon, { blockActive: true, cullHits: s.cullHits }), 'FUA').scaling).toBeCloseTo(s.intuit + s.cullHits * s.cullHit, 12)
    })
  }
})

describe('Yunli through the real kernel', () => {
  for (const eidolon of [0, 1, 6]) {
    it(`E${eidolon}: Basic, Counter and Cull on one enemy`, () => {
      const t = battleOf(eidolon)
      expect(t.use('basic')).toBeCloseTo(hit(request(eidolon, { blockActive: false }), 'BASIC').damage, 6)
      // The Counter has True Sunder's ATK, the 4-piece and one Merit from itself.
      expect(t.attacked()).toBeCloseTo(hit(request(eidolon, { blockActive: false, atk: 0.3, valorous: true, merits: 1 }), 'FUA').damage, 6)
      t.ult()
            // Cull: Fribbels' own single-hit total for 6 (9) extra hits, with a Firedance stack and a second Merit.
      const s = yunliScalings(eidolon)
      const own = hit(request(eidolon, { blockActive: true, cullHits: s.cullHits, atk: 0.3, valorous: true, merits: 2, firedance: 1 }), 'FUA').damage
      expect(t.attacked()).toBeCloseTo(own, 6)
      // Toughness: Basic 30, Counter 30, Cull 60 + 6 (9) x 15; nothing breaks the 480.
      expect(t.battle.enemies.toughness('enemy1')).toBeCloseTo(480 - 30 - 30 - 60 - s.cullHits * 15, 9)
    })
  }

  it('the draft standard build loads, resolves and prices', () => {
    const file = loadStandardBuild('1221', 0)
    expect(file.relicSets).toMatchObject({ fourPiece: { setId: '120' } })
    expect(file.ornamentSet.setId).toBe('315')
    const standard = resolveStandardBuild(file).build
    expect(kernel.actionDamage({ ...request(0, { blockActive: false }), build: standard }).hits.FUA![0]!.damage).toBeGreaterThan(0)
  })
})


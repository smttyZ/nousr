import { beforeAll, describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { ChampionOfStreetwiseBoxing } from '../../equipment/championOfStreetwiseBoxing'
import { FirmamentFrontlineGlamoth } from '../../equipment/firmamentFrontlineGlamoth'
import { Swordplay } from '../../equipment/swordplay'
import { Sushang, sushangScalings } from '../../kits/sushang'
import type { Rule } from '../../scenario/types'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Sushang through the real kernel, with Swordplay priced once. */
const profile = loadEnemyProfile('generic-moc')
let kernel: FribbelsKernel
let build: KernelBuild
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolveStandardBuild(loadStandardBuild('1206', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD }).build
})

function unit(eidolon: number) {
  return { characterId: '1206', lightConeId: '21010', eidolon, superimposition: 5 }
}

const request = (eidolon = 0, triggerStacks = 0, sameTargetHitStacks = 0, injected: InjectedBuff[] = []): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: { ultBuffedState: false, talentSpdBuffStacks: 0, skillExtraHits: 1, skillTriggerStacks: triggerStacks, e2DmgReductionBuff: false },
    lightConeConditionals: { sameTargetHitStacks },
  },
  teammates: [],
  build,
  injectedBuffs: injected,
  enemy: { count: 1, level: profile.level, maxToughness: 10_000, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

const hits = (r: DamageRequest) => kernel.actionDamage(r).hits

describe('Sushang: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 3, 5]) {
    it(`E${eidolon}: BASIC, SKILL, Sword Stance and ULT multiples`, () => {
      const h = hits(request(eidolon))
      const s = sushangScalings(eidolon)
      expect(h.BASIC![0]!.scaling).toBeCloseTo(s.basic, 12)
      expect(h.SKILL![0]!.scaling).toBeCloseTo(s.skill, 12)
      expect(h.SKILL![1]!.scaling).toBeCloseTo(s.stance, 12)
      expect(h.ULT![0]!.scaling).toBeCloseTo(s.ult, 12)
    })
  }

  it('Riposte stacks raise Sword Stance and not the slash', () => {
    const none = hits(request(0, 0)).SKILL!
    const ten = hits(request(0, 10)).SKILL!
    expect(ten[0]!.damage).toBeCloseTo(none[0]!.damage, 6)
    expect(ten[1]!.damage).toBeGreaterThan(none[1]!.damage)
  })
})

describe('Swordplay, priced once', () => {
  it('S5 gives 16% DMG per stack', () => {
    const five = hits(request(0, 0, 5)).SKILL![0]!.damage
    const injected = hits(request(0, 0, 0, [{ stat: 'DMG_PERCENT', value: 5 * 0.16, target: 'self' }])).SKILL![0]!.damage
    expect(five).toBeCloseTo(injected, 4)
    expect(five).toBeGreaterThan(hits(request(0, 0, 0)).SKILL![0]!.damage)
  })
})

function sushang(eidolon: number): MemberSetup {
  const stats = kernel.basicStats(unit(eidolon), build)
  return {
    key: 'su',
    kit: Sushang,
    eidolon,
    affinitiveEidolon: false,
    // Alone on the field, so that the enemies' attacks cannot down her in the middle of the run.
    stats: { maxHp: 1e9, def: stats.DEF, baseSpd: 107 },
    kernel: { unit: unit(eidolon), build },
    equipment: { lightCone: Swordplay, sets: [{ module: ChampionOfStreetwiseBoxing, pieces: 4 }, { module: FirmamentFrontlineGlamoth, pieces: 2 }] },
  }
}

describe('Sushang through the real kernel', () => {
  const policy: Rule[] = [
    { unit: 'su', use: 'ultimate', when: [] },
    { unit: 'su', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
    { unit: 'su', use: 'basic', when: [] },
  ]
  for (const enemyCount of [1, 3, 5]) {
    for (const eidolon of [0, 6]) {
      it(`runs ${enemyCount} enemies at E${eidolon} with the Technique on`, () => {
        const battle = new Battle({
          members: [sushang(eidolon)],
          policy,
          profile,
          enemyCount,
          weaknesses: 'all',
          cycles: 5,
          start: { energy: 1, skillPoints: 3, techniques: true },
          kernel,
        })
        const names: string[] = []
        battle.timeline.bus.on('actionUsed', (a) => names.push(a.action))
        const result = battle.run()
        expect(Number.isFinite(result.totalDamage)).toBe(true)
        expect(result.totalDamage).toBeGreaterThan(0)
        expect(names).toContain('ultimate')
        expect(names).toContain('skill')
      })
    }
  }

  it('the shipped standard build loads, passes its SPD target and prices', () => {
    const file = loadStandardBuild('1206', 0)
    expect(file.name).toBe('Sushang')
    expect(kernel.basicStats(unit(0), build).SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
  })
})

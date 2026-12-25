import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { AThanklessCoronation } from '../../equipment/aThanklessCoronation'
import { InertSalsotto } from '../../equipment'
import { WavestriderCaptain } from '../../equipment/wavestriderCaptain'
import { Saber, saberScalings } from '../../kits/saber'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Saber through the real kernel: what NouSR deals is what Fribbels prices for the state the text gives, with the switches
 * written here by hand. Actions are driven by hand.
 */
const build: KernelBuild = {
  relicSet1: Sets.WavestriderCaptain,
  relicSet2: Sets.WavestriderCaptain,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Wind_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CD]: 12, [Stats.CR]: 7, [Stats.ATK_P]: 5 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1014', lightConeId: '23045', eidolon, superimposition: 1 })

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const saber = (eidolon: number): MemberSetup => ({
  key: 's',
  kit: Saber,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 101 },
  kernel: { unit: unit(eidolon), build },
  equipment: { lightCone: AThanklessCoronation, sets: [{ module: WavestriderCaptain, pieces: 4 }, { module: InertSalsotto, pieces: 2 }] },
})

function battleOf(eidolon: number, enemies: number) {
  const battle = new Battle({ members: [saber(eidolon)], policy: [], profile, enemyCount: enemies, weaknesses: 'all', cycles: 1, start: { energy: 0.5, skillPoints: 3, techniques: false }, kernel })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.member('s').instance.onBattleStart!({ techniques: false })
  /** The damage of one action, and whether any enemy was broken before it (the toughness bar empties over a test). */
  const act = (name: string) => {
    const before = dealt.length
    battle.member('s').instance.actions[name]!.use()
    return dealt.slice(before).reduce((sum, d) => sum + d.damage, 0)
  }
  return { battle, act, setEnergy: (v: number) => battle.party.setEnergy('s', v) }
}

interface State {
  scepter?: boolean
  talent?: boolean
  skillCd?: boolean
  lc?: boolean
  /** Core Resonance points gained so far (B3 and E2 count them). */
  gained: number
  ultimates?: number
}

/** Fribbels' own switches for a state, at the points gained; the ones with full-stack switches are injected. */
const request = (eidolon: number, state: State, enemies: number): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      enhancedBasic: state.scepter ?? false,
      enhancedSkill: false,
      coreResonanceStacks: 0,
      talentDmgBuff: state.talent ?? false,
      crBuff: true,
      cdBuff: state.skillCd ?? false,
      coreResonanceCdBuff: false,
      e2Buffs: false,
      e4ResPen: false,
      gilgameshFuaBuff: false,
      e1DmgBuff: true,
      e6ResPen: true,
    },
    lightConeConditionals: { ultAtkBoost: state.lc ?? false, energyAtkBuff: state.lc ?? false },
  },
  injectedBuffs: [
      { stat: 'CRIT_DMG', value: 0.04 * Math.min(8, state.gained), target: 'self' },
      ...(eidolon >= 2 ? [{ stat: 'DEF_PEN' as const, value: 0.01 * Math.min(15, state.gained), target: 'self' as const }] : []),
      ...(eidolon >= 4 ? [{ stat: 'RES_PEN' as const, value: 0.08 + 0.04 * (state.ultimates ?? 0), target: 'self' as const }] : []),
  ],
  teammates: [],
  build,
  setConditionals: { [Sets.WavestriderCaptain]: false },
  enemy: { count: enemies, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

const perPercent = (r: DamageRequest, ability: string) => {
  const h = kernel.actionDamage(r).hits[ability]![0]!
  return h.damage / h.scaling!
}

describe('Saber: the kit\'s multiples are Fribbels\' where Fribbels has them', () => {
  for (const eidolon of [0, 3, 5, 6]) {
    it(`E${eidolon}`, () => {
      const s = saberScalings(eidolon)
      const hit = (conditionals: Record<string, boolean | number>, ability: string, enemies: number) => {
        const r = request(eidolon, { gained: 0 }, enemies)
        Object.assign(r.attacker.characterConditionals!, conditionals)
        return kernel.actionDamage(r).hits[ability]![0]!.scaling
      }
      expect(hit({}, 'BASIC', 3)).toBeCloseTo(s.basic, 12)
      expect(hit({ enhancedBasic: true }, 'BASIC', 3)).toBeCloseTo(s.scepter, 12)
      expect(hit({ enhancedBasic: true }, 'BASIC', 1)).toBeCloseTo(s.scepter + s.scepterOne, 12)
      expect(hit({ enhancedSkill: true, coreResonanceStacks: 5 }, 'SKILL', 1)).toBeCloseTo(s.skill + 5 * s.skillPerPoint, 12)
      expect(hit({}, 'ULT', 1)).toBeCloseTo(s.ult + 10 * s.bounce, 12)
    })
  }

  it('Fribbels has no extra for 2 enemies; the text does, and the kit follows the text', () => {
    const r = request(0, { gained: 0, scepter: true }, 2)
    expect(kernel.actionDamage(r).hits.BASIC![0]!.scaling).toBeCloseTo(1.5, 12)
  })

  it('full stacks injected equal Fribbels\' own switches (B3, E2, E4)', () => {
    const own = request(4, { gained: 0 }, 1)
    Object.assign(own.attacker.characterConditionals!, { coreResonanceCdBuff: true, e2Buffs: true, e4ResPen: true })
    own.injectedBuffs = []
    const injected = request(4, { gained: 15, ultimates: 3 }, 1)
    expect(kernel.actionDamage(injected).hits.ULT![0]!.damage).toBeCloseTo(kernel.actionDamage(own).hits.ULT![0]!.damage, 6)
  })
})

describe('Saber through the real kernel', () => {
  for (const eidolon of [0, 2, 4]) {
    it(`E${eidolon}: Skill, Ultimate, Golden Scepter, against one enemy`, () => {
      const t = battleOf(eidolon, 1)
      const s = saberScalings(eidolon)
      // 1 Core Resonance, 180 energy (60% raises it to 216): the Skill is not enhanced and gains 3 first.
      t.setEnergy(100)
      expect(t.act('skill')).toBeCloseTo(s.skill * perPercent(request(eidolon, { gained: 4, skillCd: true }, 1), 'SKILL'), 6)

      t.setEnergy(360)
      // E1 and up give 1 more after the Skill (and after the Golden Scepter, too late to show here).
      const e1 = eidolon >= 1 ? 1 : 0
      // The Ultimate: 3 more points and the Talent and light cone buffs before its damage.
      const ult = request(eidolon, { gained: 7 + e1, talent: true, skillCd: true, lc: true }, 1)
      expect(t.act('ultimate')).toBeCloseTo((s.ult + 10 * s.bounce) * perPercent(ult, 'ULT'), 6)

      const scepter = request(eidolon, { gained: 9 + e1, talent: true, skillCd: true, lc: true, scepter: true, ultimates: 1 }, 1)
      // The toughness the Skill and Ultimate took may have broken the enemy (x1.0 instead of x0.9).
      scepter.enemy!.weaknessBroken = t.battle.enemies.isBroken('enemy1')
      expect(t.act('basic')).toBeCloseTo((s.scepter + s.scepterOne) * perPercent(scepter, 'BASIC'), 6)
    })
  }

  it('two enemies: the Golden Scepter deals 300% to each', () => {
    const t = battleOf(0, 2)
    t.setEnergy(360)
    t.act('ultimate')
    const r = request(0, { gained: 6, talent: true, lc: true, scepter: true }, 2)
    r.enemy!.weaknessBroken = t.battle.enemies.isBroken('enemy1')
    const one = perPercent(r, 'BASIC')
    expect(t.act('basic')).toBeCloseTo(2 * 3.0 * one, 6)
  })

  it('a 4-cycle run: Ultimate, then the Golden Scepter, and Mana Burst gives an extra action at the same moment', () => {
    const battle = new Battle({
      members: [saber(0)], policy: [{ unit: 's', use: 'ultimate', when: [] }, { unit: 's', use: 'skill', when: [] }, { unit: 's', use: 'basic', when: [] }],
      profile, enemyCount: 3, weaknesses: 'all', cycles: 4, start: { energy: 0.5, skillPoints: 3, techniques: true }, kernel,
    })
    const log: { action: string, at: number }[] = []
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 's') log.push({ action: a.action, at: battle.timeline.order().find((o) => o.unit === 's')?.av ?? -1 })
    }, { priority: -20 })
    const result = battle.run()
    const names = log.map((l) => l.action)
    expect(names).toContain('ultimate')
    // Every Ultimate is followed by the Golden Scepter before any Skill.
    names.forEach((name, i) => {
      if (name === 'ultimate') expect(names.slice(i + 1).find((n) => n !== 'ultimate') ?? 'basic').toBe('basic')
    })
    // At least one action left her next turn at 0 action value: Mana Burst.
    expect(log.some((l) => l.at === 0)).toBe(true)
    expect(result.cycles).toBe(4)
    console.log(log.map((l) => `${l.action}${l.at === 0 ? '*' : ''}`).join(' '))
  })

  it('the draft standard build loads and resolves', () => {
    const file = loadStandardBuild('1014', 0)
    const resolved = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(resolved.build.ornamentSet).toBe(Sets.InertSalsotto)
    expect(resolved.build.body).toBe(Stats.CR)
  })
})

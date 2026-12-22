import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { PrisonerInDeepConfinement } from '../../equipment/prisonerInDeepConfinement'
import { ReforgedRemembrance } from '../../equipment/reforgedRemembrance'
import { RevelryByTheSea } from '../../equipment/revelryByTheSea'
import { TheEdaciousHeretic } from '../../equipment/theEdaciousHeretic'
import { BlackSwan, blackSwanScalings } from '../../kits/blackSwan'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Black Swan (buffed, 1307b1) through the real kernel: every hit NouSR deals is priced as Fribbels prices it for the
 * enemy's state, with the switches written here from the in-game text.
 */
const build: KernelBuild = {
  relicSet1: Sets.PrisonerInDeepConfinement,
  relicSet2: Sets.PrisonerInDeepConfinement,
  ornamentSet: Sets.RevelryByTheSea,
  body: Stats.EHR,
  feet: Stats.SPD,
  planarSphere: Stats.ATK_P,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 8, [Stats.ATK]: 10, [Stats.EHR]: 5 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1307b1', lightConeId: '23022', eidolon, superimposition: 1 })

interface State {
  stacks: number
  arcana: boolean
  defDown: boolean
  epiphany: boolean
  prophet: number
  /** DoTs on the enemy as Prisoner counts them: Arcana is one. */
  dots: number
}
const FULL: State = { stacks: 10, arcana: true, defDown: true, epiphany: true, prophet: 4, dots: 3 }

const request = (eidolon: number, state: State, equipped: KernelBuild = build, setConditionals?: Record<string, number | boolean>): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      skillDefShred: state.defDown,
      epiphanyDebuff: state.epiphany,
      arcanaStacks: state.stacks,
      ehrToDmgBoost: true,
      e1ResReduction: state.arcana,
      e4Vulnerability: true,
      tickCoefficient: 1,
    },
    lightConeConditionals: { prophetStacks: state.prophet },
  },
  teammates: [],
  build: equipped,
  setConditionals: setConditionals ?? { [Sets.PrisonerInDeepConfinement]: state.dots },
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const rate = (h: { damage: number, scaling?: number }) => h.damage / h.scaling!

describe('Black Swan: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 1, 3, 5, 6]) {
    it(`E${eidolon}: BASIC, SKILL, ULT and Arcana`, () => {
      const s = blackSwanScalings(eidolon)
      const r = request(eidolon, FULL)
      expect(hit(r, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(r, 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(r, 'ULT').scaling).toBeCloseTo(s.ult, 12)
      expect(hit(r, 'DOT').scaling).toBeCloseTo(s.dot + s.perStack * 10, 12)
    })
  }

  it('each switch raises the DoT: DEF down, Epiphany, Prophet', () => {
    const full = rate(hit(request(0, FULL), 'DOT'))
    for (const off of [{ defDown: false }, { epiphany: false }, { prophet: 0 }]) {
      expect(rate(hit(request(0, { ...FULL, ...off }), 'DOT'))).toBeLessThan(full)
    }
  })

  it('The Edacious Heretic\'s ATK switch raises her hits', () => {
    const heretic = { ...build, relicSet1: Sets.TheEdaciousHeretic, relicSet2: Sets.TheEdaciousHeretic }
    const on = rate(hit(request(0, FULL, heretic, { [Sets.TheEdaciousHeretic]: true }), 'BASIC'))
    const off = rate(hit(request(0, FULL, heretic, { [Sets.TheEdaciousHeretic]: false }), 'BASIC'))
    expect(on).toBeGreaterThan(off)
  })
})

const swan = (eidolon: number, equipped: KernelBuild = build): MemberSetup => ({
  key: 'bs',
  kit: BlackSwan,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: unit(eidolon), build: equipped },
  equipment: {
    lightCone: ReforgedRemembrance,
    sets: [
      { module: equipped !== build ? TheEdaciousHeretic : PrisonerInDeepConfinement, pieces: 4 },
      { module: RevelryByTheSea, pieces: 2 },
    ],
  },
})

function fight(eidolon: number, equipped: KernelBuild = build) {
  const battle = new Battle({ members: [swan(eidolon, equipped)], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 5, techniques: false }, kernel })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const instance = battle.member('bs').instance
  instance.onBattleStart!({ techniques: false })
  const after = (run: () => void) => {
    const before = dealt.length
    run()
    return dealt.slice(before).filter((d) => d.ability !== 'BREAK').reduce((sum, d) => sum + d.damage, 0)
  }
  const stacks = () => instance.quantities!.arcana!() as number
  return { battle, instance, after, stacks }
}

describe('Black Swan through the real kernel', () => {
  for (const eidolon of [0, 6]) {
    it(`E${eidolon}: the Ultimate, then the enemy's turn under Epiphany`, () => {
      const t = fight(eidolon)
      const s = blackSwanScalings(eidolon)
      t.battle.party.setEnergy('bs', 120)
      const full: State = { ...FULL, dots: 1 }
      const ult = after(t, () => t.instance.actions.ultimate!.use())
      // Arcana is on from battle start, so all four Prophet stacks are.
      expect(ult).toBeCloseTo(rate(hit(request(eidolon, full), 'ULT')) * s.ult, 6)

      const held = t.stacks()
      expect(held).toBeGreaterThan(6)
      const tick = after(t, () => t.battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 } as TurnInfo))
      const state: State = { ...full, stacks: held }
      expect(tick).toBeCloseTo(rate(hit(request(eidolon, state), 'DOT')) * (s.dot + s.perStack * held), 6)
    })
  }

  it('The Edacious Heretic: the Basic ATK that triggers it has it', () => {
    const heretic = { ...build, relicSet1: Sets.TheEdaciousHeretic, relicSet2: Sets.TheEdaciousHeretic }
    const t = fight(0, heretic)
    const state: State = { ...FULL, epiphany: false }
    const expected = rate(hit(request(0, state, heretic, { [Sets.TheEdaciousHeretic]: true }), 'BASIC'))
    expect(after(t, () => t.instance.actions.basic!.use())).toBeCloseTo(expected, 6)
  })

  it('her standard build loads, meets 133.34 SPD, and prices', () => {
    const file = loadStandardBuild('1307', 1)
    const { build: resolved, report } = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(report.spd).toBeDefined()
    expect(kernel.basicStats(unit(0), resolved).SPD).toBeGreaterThanOrEqual(133.34)
    expect(hit(request(0, FULL, resolved), 'DOT').damage).toBeGreaterThan(0)
  })
})

function after(t: ReturnType<typeof fight>, run: () => void): number {
  return t.after(run)
}

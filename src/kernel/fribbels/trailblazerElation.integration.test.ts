import { beforeAll, describe, expect, it } from 'vitest'
import { Sets } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { ElationBrimmingWithBlessings } from '../../equipment/elationBrimmingWithBlessings'
import { lightConeWithoutBehaviour, type LightConeModule } from '../../equipment/equipment'
import { EverGloriousMagicalGirl } from '../../equipment/everGloriousMagicalGirl'
import { PunklordeStageZero } from '../../equipment/punklordeStageZero'
import { Sparxie } from '../../kits/sparxie'
import { TrailblazerElation, TrailblazerElationStelle } from '../../kits/trailblazerElation'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageKernel, DamageRequest, KernelBuild, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

const profile = loadEnemyProfile('generic-moc')
const unit = (characterId = '8009', eidolon = 0): KernelUnit => ({ characterId, lightConeId: '24006', eidolon, superimposition: 1 })

let kernel: FribbelsKernel
let build: KernelBuild
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolveStandardBuild(loadStandardBuild('8009', 0), { spd: (b) => kernel.basicStats(unit(), b).SPD }).build
})

/** The Trailblazer alone against `enemyCount` enemies, with every request the battle made and the damage by ability. */
function alone(eidolon: number, enemyCount: number, characterId = '8009') {
  const requests: DamageRequest[] = []
  const recording: DamageKernel = {
    actionDamage: (r) => {
      requests.push(r)
      return kernel.actionDamage(r)
    },
  }
  const u = unit(characterId, eidolon)
  const stats = kernel.basicStats(u, build)
  const battle = new Battle({
    members: [{
      key: 'tb', kit: characterId === '8009' ? TrailblazerElation : TrailblazerElationStelle, eidolon, affinitiveEidolon: false,
      stats: { maxHp: stats.HP, def: stats.DEF, baseSpd: stats.baseSPD },
      kernel: { unit: u, build },
    }],
    policy: [], profile, enemyCount, weaknesses: 'all', cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: recording,
  })
  let damage = 0
  battle.timeline.bus.on('damageDealt', (d) => (damage += d.damage))
  battle.elation.start()
  const run = (body: () => void) => {
    damage = 0
    body()
    return damage
  }
  /** Fribbels' own answer to the battle's last request, with the conditionals written here instead of the kit's. */
  const fribbels = (characterConditionals: Record<string, number | boolean>) => {
    const r = requests.at(-1)!
    return kernel.actionDamage({ ...r, attacker: { ...r.attacker, characterConditionals } })
  }
  const actions = battle.member('tb').instance.actions
  return { battle, run, fribbels, actions }
}

const plain = { ultCdBuff: false, atkToElation: true, e2UltElation: false, e4Vulnerability: false, e6CritDmg: false }

describe('Trailblazer (Elation) in the Fribbels kernel', () => {
  it('a Basic ATK, a Skill and an Elation Skill match Fribbels\' own numbers, at E0, E3 and E5, under both ids', () => {
    for (const [eidolon, id] of [[0, '8009'], [3, '8009'], [5, '8009'], [0, '8010']] as const) {
      const t = alone(eidolon, 3, id)

      const basic = t.run(() => t.actions.basic!.use())
      expect(basic).toBeCloseTo(t.fribbels({ ...plain, certifiedBanger: true, certifiedBangerStacks: 20 }).hits.BASIC![0]!.damage, 6)

      // The Skill's two parts, each on all 3 enemies: 20 Certified Banger from the start of the battle.
      const skill = t.run(() => t.actions.skill!.use())
      const hits = t.fribbels({ ...plain, certifiedBanger: true, certifiedBangerStacks: 20 }).hits.SKILL!
      expect(hits).toHaveLength(2)
      expect(skill).toBeCloseTo(3 * (hits[0]!.damage + hits[1]!.damage), 6)

      // Fribbels' one Elation Skill hit is its total per enemy: bounces and split together.
      const elationSkill = t.run(() => t.battle.elation.useElationSkill('tb', 20))
      const hit = t.fribbels({ ...plain, certifiedBanger: true, punchlineStacks: 20, e4Vulnerability: eidolon >= 4 }).hits.ELATION_SKILL![0]!
      expect(hit.damage).toBeGreaterThan(0)
      expect(elationSkill).toBeCloseTo(3 * hit.damage, 6)
    }
  })

  it('matches Fribbels on one enemy too, and E6 takes the CRIT DMG switch', () => {
    const t = alone(6, 1)
    const elationSkill = t.run(() => t.battle.elation.useElationSkill('tb', 20))
    // E4 is on the enemy by then, E6 on her.
    const on = { ...plain, e4Vulnerability: true, e6CritDmg: true, punchlineStacks: 20 }
    expect(elationSkill).toBeCloseTo(t.fribbels(on).hits.ELATION_SKILL![0]!.damage, 6)
    for (const off of [{ e4Vulnerability: false }, { e6CritDmg: false }]) {
      expect(t.fribbels({ ...on, ...off }).hits.ELATION_SKILL![0]!.damage).toBeLessThan(elationSkill)
    }
  })

  const price = (characterConditionals: Record<string, number | boolean>, teammate?: Record<string, number | boolean>, lc?: boolean) =>
    kernel.actionDamage({
      attacker: { characterId: '1501', lightConeId: '21018', eidolon: 0, superimposition: 1, characterConditionals },
      teammates: teammate === undefined ? [] : [{ ...unit('8009', 6), characterConditionals: teammate, lightConeConditionals: { elationBuff: lc === true } }],
      build,
      enemy: { count: 1, level: 95, maxToughness: 480, resistance: 0.2, elementalWeak: true },
    })

  it('gives a teammate its CRIT DMG, E2, E4 and the light cone only through their switches', () => {
    const c = { punchlineStacks: 20 }
    const off = { ultCdBuff: false, e2UltElation: false, e4Vulnerability: false }
    const hit = (teammate: Record<string, boolean>, lc = false) => price(c, teammate, lc).hits.ELATION_SKILL![0]!.damage
    const none = hit(off)
    expect(hit({ ...off, ultCdBuff: true })).toBeGreaterThan(none)
    expect(hit({ ...off, e2UltElation: true })).toBeGreaterThan(none)
    expect(hit({ ...off, e4Vulnerability: true }) / none).toBeCloseTo(1.1, 6)
    expect(hit(off, true)).toBeGreaterThan(none)
  })
})

describe('Trailblazer (Elation) with Sparxie in a battle with the real kernel', () => {
  it('runs on its standard build: Ultimates on Sparxie, her Elation Skill outside Aha, buffs that raise the damage', () => {
    const run = (withLightCone: boolean) => {
      const member = (key: string, kit: typeof Sparxie, id: string, lightConeId: string, baseSpd: number): MemberSetup => {
        const u = { characterId: id, lightConeId, eidolon: 0, superimposition: 1 }
        const stats = kernel.basicStats(u, build)
        // A module-less light cone keeps Fribbels' defaults (the buff always on), so "without" switches it off explicitly.
        const blank = lightConeWithoutBehaviour({ id: lightConeId, name: 'x', reason: 'test' })
        const off: LightConeModule = { ...blank, create: () => ({ teammateState: () => ({ lightConeConditionals: { elationBuff: false } }) }) }
        return {
          key, kit, eidolon: 0, affinitiveEidolon: false,
          stats: { maxHp: stats.HP * 1000, def: stats.DEF, baseSpd, energyRegen: stats.ERR },
          kernel: { unit: u, build },
          equipment: {
            lightCone: key !== 'tb' ? blank : withLightCone ? ElationBrimmingWithBlessings : off,
            sets: key === 'tb' ? [{ module: EverGloriousMagicalGirl, pieces: 4 }, { module: PunklordeStageZero, pieces: 2 }] : [],
          },
        }
      }
      return new Battle({
        members: [member('tb', TrailblazerElation, '8009', '24006', 140), member('spx', Sparxie, '1501', '21018', 120)],
        policy: [
          { unit: 'tb', use: 'ultimate', when: [], target: 'spx' },
          { unit: 'spx', use: 'ultimate', when: [] },
          { unit: 'tb', use: 'skill', when: [] },
          { unit: 'tb', use: 'basic', when: [] },
          { unit: 'spx', use: 'basic', when: [] },
        ],
        profile, enemyCount: 3, weaknesses: 'all', cycles: 3,
        start: { energy: 0.5, skillPoints: 3, techniques: false },
        kernel,
      }).run()
    }
    const result = run(true)
    const first = result.actions.findIndex((a) => a.actor === 'tb' && a.action === 'ultimate')
    expect(first).toBeGreaterThanOrEqual(0)
    expect(result.actions[first + 1]).toMatchObject({ actor: 'spx', action: 'elation_skill' })
    expect(result.damageByMember.tb).toBeGreaterThan(0)
    expect(result.damageByMember.spx).toBeGreaterThan(run(false).damageByMember.spx!)
  })
})

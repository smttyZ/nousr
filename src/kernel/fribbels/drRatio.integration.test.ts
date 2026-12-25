import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { BaptismOfPureThought } from '../../equipment/baptismOfPureThought'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import { DrRatio, drRatioScalings } from '../../kits/drRatio'
import type { Kit } from '../../kits/kit'
import { loadStandardBuild } from '../../standard/load'
import type { ConditionalValues, DamageKernel, DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Dr. Ratio through the real kernel: every action's price is Fribbels' own number for the same state, the switches the kit and
 * Baptism of Pure Thought set are live, and the locked-trace buff is accepted.
 */

const build: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.DuranDynastyOfRunningWolves,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Imaginary_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CD]: 12, [Stats.CR]: 10, [Stats.ATK_P]: 2 },
}
const profile = loadEnemyProfile('generic-moc')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const allyKit: Kit = {
  characterId: '1308',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function fight(eidolon: number, levels?: LevelView) {
  const requests: DamageRequest[] = []
  const recording: DamageKernel = {
    actionDamage(request) {
      requests.push(structuredClone(request))
      return kernel.actionDamage(request)
    },
  }
  const dr: MemberSetup = {
    key: 'dr',
    kit: DrRatio,
    eidolon,
    affinitiveEidolon: false,
    ...(levels && { levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 103 },
    kernel: { unit: { characterId: '1305', lightConeId: '23020', eidolon, superimposition: 1 }, build },
    equipment: { lightCone: BaptismOfPureThought, sets: [] },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build },
  }
  const battle = new Battle({
    members: [dr, ally],
    policy: [{ unit: 'dr', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: recording,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: false })
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  const me = battle.member('dr').instance
  const act = () => battle.member('ally').instance.actions.basic!.use()
  const ult = () => {
    battle.party.setEnergy('dr', 140)
    me.actions.ultimate!.use()
  }
  const debuff = (n: number) => {
    for (let i = 0; i < n; i++) battle.applyDebuff({ id: `d${i}`, target: battle.primary, source: 'ally' })
  }
  return { battle, requests, actions, me, act, ult, debuff }
}

const lastOwn = (requests: DamageRequest[]) => requests.filter((r) => r.attacker.characterId === '1305').at(-1)!

describe('Dr. Ratio through Fribbels', () => {
  for (const eidolon of [0, 3, 5, 6]) {
    it(`E${eidolon}: the kit's multiples are Fribbels' and each action's price is its number`, () => {
      const t = fight(eidolon)
      const s = drRatioScalings(eidolon)
      // Three debuffs make the Talent's chance 100%, so the Follow-Up is a whole one.
      t.debuff(3)
      const price = (run: () => void, ability: string, scaling: number, action: string) => {
        const before = t.actions.length
        run()
        const request = t.requests.filter((r) => r.attacker.characterId === '1305').at(-1)!
        const answer = kernel.actionDamage(request)
        expect(answer.hits[ability]![0]!.scaling).toBeCloseTo(scaling, 9)
        const mine = t.actions.slice(before).find((a) => a.action === action)!.damage
        return { mine, answer }
      }
      const basic = price(() => t.me.actions.basic!.use(), 'BASIC', s.basic, 'basic')
      expect(basic.mine).toBeCloseTo(basic.answer.damage.BASIC!, 4)
      const ult = price(t.ult, 'ULT', s.ult, 'ultimate')
      expect(ult.mine).toBeCloseTo(ult.answer.damage.ULT!, 4)
      // The Folly's Follow-Up after the ally's attack: the whole of Fribbels' FUA, E2's hit included.
      const fua = price(t.act, 'FUA', s.talent, 'talent_follow_up')
      expect(fua.mine).toBeCloseTo(fua.answer.damage.FUA!, 4)
    })
  }

  it('the Skill: priced with the Summation gained by it, before Inference', () => {
    const t = fight(0)
    t.debuff(2)
    t.me.actions.skill!.use()
    const skill = t.requests.find((r) => r.attacker.characterId === '1305')!
    expect(skill.attacker.characterConditionals).toMatchObject({ summationStacks: 2, enemyDebuffStacks: 2 })
    expect(skill.attacker.lightConeConditionals).toMatchObject({ debuffCdStacks: 2, postUltBuff: false })
    expect(t.actions.find((a) => a.action === 'skill')!.damage).toBeCloseTo(kernel.actionDamage(skill).damage.SKILL!, 4)
    // The Follow-Up is priced after Inference: 3 debuffs, 80% of the whole.
    const fua = lastOwn(t.requests)
    expect(fua.attacker.characterConditionals).toMatchObject({ enemyDebuffStacks: 3 })
    expect(t.actions.find((a) => a.action === 'talent_follow_up')!.damage).toBeCloseTo(0.8 * kernel.actionDamage(fua).damage.FUA!, 4)
  })

  it('E2 prices its Additional DMG as Fribbels does', () => {
    const with2 = fight(2)
    const with1 = fight(1)
    for (const t of [with2, with1]) {
      t.debuff(4)
      t.ult()
      t.act()
    }
    const request = lastOwn(with2.requests)
    expect(kernel.actionDamage(request).hits.FUA).toHaveLength(2)
    const damage = (t: ReturnType<typeof fight>) => t.actions.find((a) => a.action === 'talent_follow_up')!.damage
    expect(damage(with2)).toBeCloseTo(kernel.actionDamage(request).damage.FUA!, 4)
    expect(damage(with2)).toBeGreaterThan(damage(with1))
  })

  it('every switch the kit and the light cone set changes Fribbels\' number', () => {
    const t = fight(6)
    t.ult()
    t.act()
    const request = lastOwn(t.requests)
    const fua = (character: ConditionalValues, lightCone: ConditionalValues = {}) =>
      kernel.actionDamage({
        ...request,
        attacker: {
          ...request.attacker,
          characterConditionals: { ...request.attacker.characterConditionals, ...character },
          lightConeConditionals: { ...request.attacker.lightConeConditionals, ...lightCone },
        },
      }).damage.FUA!
    const base = fua({})
    expect(request.attacker.lightConeConditionals).toMatchObject({ postUltBuff: true })
    expect(fua({ summationStacks: 10 })).toBeGreaterThan(base)
    expect(fua({ enemyDebuffStacks: 5 })).toBeGreaterThan(base)
    expect(fua({}, { debuffCdStacks: 3 })).toBeGreaterThan(base)
    expect(fua({}, { postUltBuff: false })).toBeLessThan(base)
  })

  it('accepts the locked Deduction buff, which takes the bonus off', () => {
    const table = loadLevelTable('1305', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, true, false]
    const locked = fight(0, new LevelView(table, levels, 0))
    const full = fight(0)
    for (const t of [locked, full]) {
      t.debuff(4)
      t.me.actions.basic!.use()
    }
    const damage = (t: ReturnType<typeof fight>) => t.actions.find((a) => a.action === 'basic')!.damage
    // Fribbels' +40% is the only difference.
    expect(damage(locked)).toBeLessThan(damage(full))
    expect(lastOwn(locked.requests).injectedBuffs!.map((b) => b.value)).toContain(-0.4)
  })

  it('its standard build loads', () => {
    const standard = loadStandardBuild('1305', 0)
    expect(standard.character).toBe('1305')
  })
})

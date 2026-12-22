import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { CityOfConvergingStars } from '../../equipment/cityOfConvergingStars'
import { DuranDynastyOfRunningWolves } from '../../equipment/duranDynastyOfRunningWolves'
import { TheFinaleOfALie } from '../../equipment/theFinaleOfALie'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import { Ashveil, ashveilScalings } from '../../kits/ashveil'
import type { Kit } from '../../kits/kit'
import type { ConditionalValues, DamageKernel, DamageRequest, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Ashveil through the real kernel: every action's price is Fribbels' own number for the same state (her multiples are the ones
 * Fribbels uses), the switches the kit sets are live, the negative buffs for locked traces are accepted, and her light cone and
 * sets' conditionals are read.
 */

const build: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.CityOfConvergingStars,
  body: Stats.CR,
  feet: Stats.SPD,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CD]: 12, [Stats.CR]: 10, [Stats.ATK_P]: 2 },
}
const profile = loadEnemyProfile('generic-moc')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const unit = (eidolon: number) => ({ characterId: '1504', lightConeId: '23056', eidolon, superimposition: 1 })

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
  const av: MemberSetup = {
    key: 'av',
    kit: Ashveil,
    eidolon,
    affinitiveEidolon: false,
    ...(levels && { levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 106 },
    kernel: { unit: unit(eidolon), build },
    equipment: {
      lightCone: TheFinaleOfALie,
      sets: [{ module: CityOfConvergingStars, pieces: 2 }],
    },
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
    members: [av, ally],
    policy: [{ unit: 'av', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: recording,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: false })
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  const me = battle.member('av').instance
  return { battle, requests, actions, me }
}

/** Fribbels' answer for the last request priced for Ashveil. */
const lastOwn = (requests: DamageRequest[]) => requests.filter((r) => r.attacker.characterId === '1504').at(-1)!

describe('Ashveil through Fribbels', () => {
  for (const eidolon of [0, 3, 5, 6]) {
    it(`E${eidolon}: the kit's multiples are Fribbels' and each action's price is its number`, () => {
      const t = fight(eidolon)
      const s = ashveilScalings(eidolon)
      const price = (run: () => void, ability: string, scaling: number) => {
        const before = t.actions.length
        run()
        const request = lastOwn(t.requests)
        const answer = kernel.actionDamage(request)
        expect(answer.hits[ability]![0]!.scaling).toBeCloseTo(scaling, 9)
        return { mine: t.actions[before]!.damage, theirs: answer.damage[ability]! }
      }
      const basic = price(() => t.me.actions.basic!.use(), 'BASIC', s.basic)
      expect(basic.mine).toBeCloseTo(basic.theirs, 4)
      const skill = price(() => t.me.actions.skill!.use(), 'SKILL', s.skill + s.skillBait)
      expect(skill.mine).toBeCloseTo(skill.theirs, 4)
      // The ally's Basic ATK sets off the Talent: one Follow-Up, the second action of the pair.
      const before = t.actions.length
      t.battle.member('ally').instance.actions.basic!.use()
      const request = lastOwn(t.requests)
      const answer = kernel.actionDamage(request)
      expect(answer.hits.FUA![0]!.scaling).toBeCloseTo(s.talent, 9)
      expect(t.actions[before + 1]!.damage).toBeCloseTo(answer.damage.FUA!, 4)
    })
  }

  it('the Ultimate and its enhanced Follow-Up: ULT is Fribbels\' number, the Follow-Up prices each instance at its own Gluttony', () => {
    const t = fight(0)
    t.me.actions.skill!.use()
    t.me.actions.skill!.use()
    t.battle.party.setEnergy('av', 150)
    const before = t.actions.length
    t.me.actions.ultimate!.use()
    const ult = t.requests.find((r) => r.attacker.characterId === '1504' && r.attacker.characterConditionals?.gluttonyStacks === 4)!
    expect(t.actions[before]!.damage).toBeCloseTo(kernel.actionDamage(ult).damage.ULT!, 4)
    // 4 Gluttony: the Talent hit at 4 (200%), then one bite at 0 (200%).
    // The Follow-Up's own requests: City of Converging Stars' ATK is already on for it, not for the Ultimate.
    const fua = lastOwn(t.requests)
    expect([ult, fua].map((r) => r.setConditionals!['City of Converging Stars'])).toEqual([0, 1])
    const at = (gluttonyStacks: number) =>
      kernel.actionDamage({ ...fua, attacker: { ...fua.attacker, characterConditionals: { ...fua.attacker.characterConditionals, gluttonyStacks } } }).damage.FUA!
    expect(t.actions[before + 1]!.damage).toBeCloseTo(at(4) + at(0), 4)
    expect(at(4)).toBeGreaterThan(at(0))
  })

  it('every switch the kit sets changes Fribbels\' number', () => {
    const t = fight(6)
    t.me.actions.skill!.use()
    t.battle.member('ally').instance.actions.basic!.use()
    const request = lastOwn(t.requests)
    const fua = (change: ConditionalValues) =>
      kernel.actionDamage({ ...request, attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, ...change } } }).damage.FUA!
    const base = fua({})
    expect(fua({ baitActive: false })).toBeLessThan(base)
    expect(fua({ e1TargetHpBelow50: true })).toBeGreaterThan(base)
    expect(fua({ e1DmgVulnerability: false })).toBeLessThan(base)
    expect(fua({ gluttonyStacks: 12 })).toBeGreaterThan(base)
    expect(fua({ e4AtkBuff: true })).toBeGreaterThan(base)
    expect(fua({ e6GluttonyGainedStacks: 30 })).toBeGreaterThan(base)
  })

  it('accepts the locked-trace buffs, and they take the bonuses off', () => {
    const table = loadLevelTable('1504', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, false]
    levels.abilities.skill = 6
    const view = new LevelView(table, levels, 0)
    const locked = fight(0, view)
    const full = fight(0)
    for (const t of [locked, full]) t.battle.member('ally').instance.actions.basic!.use()
    const last = (t: ReturnType<typeof fight>) => t.actions.find((a) => a.action === 'talent_follow_up')!.damage
    expect(last(locked)).toBeLessThan(last(full))
    // The ally's own attack gets less too (First Fang's CRIT DMG and the DEF reduction).
    const ally = (t: ReturnType<typeof fight>) => t.actions.find((a) => a.actor === 'ally')!.damage
    expect(ally(locked)).toBeLessThan(ally(full))
    const sent = lastOwn(locked.requests).injectedBuffs as InjectedBuff[]
    expect(sent.map((b) => b.stat)).toEqual(['DEF_PEN', 'CRIT_DMG', 'CRIT_DMG', 'DMG_PERCENT'])
  })

  it('reads the light cone and set conditionals: each raises or lowers the number', () => {
    const t = fight(0)
    t.battle.member('ally').instance.actions.basic!.use()
    const request = lastOwn(t.requests)
    const fua = (r: DamageRequest) => kernel.actionDamage(r).damage.FUA!
    const off = { ...request, attacker: { ...request.attacker, lightConeConditionals: { umbraDevourerBuff: false } } }
    expect(fua(off)).toBeLessThan(fua(request))
    expect(fua({ ...request, setConditionals: { 'City of Converging Stars': 0 } })).toBeLessThan(fua({ ...request, setConditionals: { 'City of Converging Stars': 1 } }))
    const duran = { ...request, build: { ...build, ornamentSet: Sets.DuranDynastyOfRunningWolves } }
    const merit = (n: number) => fua({ ...duran, setConditionals: { 'Duran, Dynasty of Running Wolves': n } })
    expect(merit(1)).toBeGreaterThan(merit(0))
    expect(merit(5)).toBeGreaterThan(merit(4))
    expect(DuranDynastyOfRunningWolves.name).toBe(Sets.DuranDynastyOfRunningWolves)
    expect(CityOfConvergingStars.name).toBe(Sets.CityOfConvergingStars)
  })

  it('the teammate gets the light cone\'s DMG taken and her Bait and First Fang', () => {
    const t = fight(0)
    t.battle.member('ally').instance.actions.basic!.use()
    const request = t.requests.find((r) => r.attacker.characterId === '1308')!
    const mate = request.teammates[0]!
    expect(mate.lightConeConditionals).toEqual({ umbraDevourerBuff: true })
    const basic = (change: Partial<typeof mate>) => kernel.actionDamage({ ...request, teammates: [{ ...mate, ...change }] }).damage.BASIC!
    expect(basic({ lightConeConditionals: { umbraDevourerBuff: false } })).toBeLessThan(basic({}))
    expect(basic({ characterConditionals: { ...mate.characterConditionals, baitActive: false } })).toBeLessThan(basic({}))
  })
})

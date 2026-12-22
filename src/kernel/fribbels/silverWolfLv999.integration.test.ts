import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { WelcomeToTheCosmicCity } from '../../equipment/welcomeToTheCosmicCity'
import type { Kit } from '../../kits/kit'
import { SilverWolfLv999 } from '../../kits/silverWolfLv999'
import type { DamageKernel, DamageRequest, DamageResult, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Silver Wolf LV.999 through the real kernel, against one enemy with no Imaginary weakness (so nothing breaks and every price stays
 * comparable): each action deals Fribbels' own number for the state the kit gave, Fribbels' multiples are the ones the kit uses,
 * and the switches it sets are live.
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.HP_P,
  substatRolls: { [Stats.CR]: 10, [Stats.CD]: 10, [Stats.SPD]: 4 },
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
      spend: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'spend', 'skill', () => battle.spendSkillPoints(1)) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Event {
  attacker: string
  ability: string
  damage: number
}

function fight(eidolon = 0) {
  const requests: DamageRequest[] = []
  const recording: DamageKernel = {
    actionDamage(request) {
      requests.push(structuredClone(request))
      return kernel.actionDamage(request)
    },
  }
  const unit = { characterId: '1506', lightConeId: '23057', eidolon, superimposition: 1 }
  const sw: MemberSetup = {
    key: 'sw',
    kit: SilverWolfLv999,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 110 },
    kernel: { unit, build },
    equipment: { lightCone: WelcomeToTheCosmicCity, sets: [] },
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
    members: [sw, ally],
    policy: [{ unit: 'sw', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: ['Fire'],
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: recording,
  })
  const events: Event[] = []
  battle.timeline.bus.on('damageDealt', (e) => events.push({ attacker: e.attacker, ability: e.ability, damage: e.damage }))
  battle.elation.start()
  const me = battle.member('sw').instance
  const use = (name: string) => me.actions[name]!.use()
  const mmr = () => me.quantities!.hidden_mmr!() as number
  /** Her MMR at its cap of 300, so that nothing an action gains moves it. */
  const cap = () => battle.elation.gainPunchline(300 - mmr(), 'ally')
  const godmode = () => {
    cap()
    use('ultimate')
    cap()
  }
  const dealt = (ability: string, attacker = 'sw') => events.filter((e) => e.attacker === attacker && e.ability === ability).reduce((a, e) => a + e.damage, 0)
  /** Fribbels' own answer for the last request that had `match`. */
  const priced = (match: (r: DamageRequest) => boolean = () => true): DamageResult => {
    const request = [...requests].reverse().find((r) => r.attacker.characterId === '1506' && match(r))
    if (!request) throw new Error('no such request')
    return kernel.actionDamage(request)
  }
  /** What she would be priced with now, changed by `change`. */
  const now = (change: Record<string, number | boolean> = {}, punchline?: number) => {
    const state = me.attackerState(battle.enemies.ids[0]!)
    return kernel.actionDamage({
      attacker: {
        ...unit,
        characterConditionals: { ...state.characterConditionals, ...(punchline !== undefined && { punchlineStacks: punchline }), ...change },
      },
      teammates: [],
      build,
      enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: false },
    })
  }
  const sum = (result: DamageResult, ability: string, hits?: number) => result.hits[ability]!.slice(0, hits).reduce((a, h) => a + h.damage, 0)
  const clear = () => (events.length = 0)
  return { battle, me, use, mmr, cap, godmode, dealt, priced, now, sum, events, requests, clear }
}

describe('Silver Wolf LV.999 through the Fribbels adapter', () => {
  it('Basic ATK and Skill deal Fribbels\' numbers, the Elation hit included', () => {
    const t = fight()
    t.use('basic')
    const basic = t.priced()
    expect(basic.hits.BASIC!.map((h) => h.scaling)).toEqual([expect.closeTo(1, 9), expect.closeTo(0.4, 9)])
    expect(t.dealt('BASIC')).toBeCloseTo(t.sum(basic, 'BASIC'), 6)
    t.use('skill')
    const skill = t.priced()
    expect(skill.hits.SKILL!.map((h) => h.scaling)).toEqual([expect.closeTo(1.6, 9), expect.closeTo(0.4, 9)])
    expect(t.dealt('SKILL')).toBeCloseTo(t.sum(skill, 'SKILL'), 6)
    expect(basic.hits.BASIC![1]!.damage).toBeGreaterThan(0)
  })

  it('uses Fribbels\' multiples at E3 and E5', () => {
    const t = fight(5)
    t.use('basic')
    t.use('skill')
    expect(t.priced().hits.BASIC!.map((h) => h.scaling)).toEqual([expect.closeTo(1.1, 9), expect.closeTo(0.44, 9)])
    expect(t.priced().hits.SKILL!.map((h) => h.scaling)).toEqual([expect.closeTo(1.76, 9), expect.closeTo(0.44, 9)])
  })

  it('Enhanced Basic ATK: the bounces and the final hit together are Fribbels\' Enhanced Basic, MMR multiplier included', () => {
    for (const eidolon of [0, 3]) {
      const t = fight(eidolon)
      t.godmode()
      t.clear()
      t.use('basic')
      const own = t.priced((r) => r.attacker.characterConditionals!.godmodePlayer === true).hits.BASIC![0]!
      expect(own.scaling).toBeCloseTo((eidolon >= 3 ? 3.74 : 3.4) * 1.3, 9)
      expect(t.dealt('BASIC')).toBeCloseTo(own.damage, 6)
      // Its 3 boxes carry the same 15% per 60 MMR, which Fribbels' own box does not.
      expect(t.dealt('UNIQUE')).toBeCloseTo(3 * 1.3 * t.sum(t.now(), 'UNIQUE'), 6)
    }
  })

  it('Enhanced Basic ATK without Certified Banger is ATK DMG at the same multiple', () => {
    const t = fight()
    t.godmode()
    for (const m of [...t.battle.timeline.modifiers.on('sw')]) t.battle.timeline.modifiers.remove('sw', m.id)
    t.clear()
    t.use('basic')
    const atk = t.now({ godmodePlayer: false, certifiedBanger: false }).hits.BASIC![0]!
    expect(t.dealt('BASIC')).toBeCloseTo((atk.damage / atk.scaling!) * 3.4 * 1.3, 6)
  })

  it('Top Loot Box from the Zone and its True DMG are Fribbels\' loot box', () => {
    const t = fight()
    t.godmode()
    t.clear()
    t.battle.member('ally').instance.actions.spend!.use()
    const box = t.sum(t.now(), 'UNIQUE')
    expect(t.now().hits.UNIQUE![0]!.scaling).toBeCloseTo(0.9, 9)
    expect(t.dealt('UNIQUE')).toBeCloseTo(box, 6)
    const sword = t.dealt('big_flipping_sword')
    expect(sword).toBeGreaterThan(0)
    expect(sword).toBeLessThan(0.2 * box)
  })

  it('Enhanced Elation Skill is Fribbels\' number at the Punchline taken into account, and E4 raises it', () => {
    for (const eidolon of [0, 4]) {
      const t = fight(eidolon)
      t.godmode()
      t.clear()
      t.battle.elation.useElationSkill('sw', 40)
      const own = t.now({}, 40)
      expect(own.hits.ELATION_SKILL![0]!.scaling).toBeCloseTo(eidolon >= 3 ? 0.945 * 6 : 0.9 * 6, 9)
      expect(t.dealt('ELATION_SKILL')).toBeCloseTo(t.sum(own, 'ELATION_SKILL'), 6)
      const off = t.sum(t.now({ e4PunchlineBoost: false }, 40), 'ELATION_SKILL')
      if (eidolon >= 4) expect(t.dealt('ELATION_SKILL') / off).toBeGreaterThan(1.5)
      else expect(t.dealt('ELATION_SKILL')).toBeCloseTo(off, 6)
    }
  })

  it('E6: the injected merrymake gives the Enhanced Basic ATK Fribbels\' own E6 number', () => {
    const t = fight(6)
    t.godmode()
    t.clear()
    t.use('basic')
    expect(t.dealt('BASIC')).toBeCloseTo(t.sum(t.now({ e6Merrymake: true }), 'BASIC', 1), 6)
    expect(t.sum(t.now({ e6Merrymake: true }), 'BASIC', 1) / t.sum(t.now(), 'BASIC', 1)).toBeCloseTo(1.5, 6)
  })

  it('has the switches live: MMR, DEF ignore of the light cone, E1 Vulnerability for the team', () => {
    const t = fight(1)
    const low = t.sum(t.now({ hiddenMmr: 0 }), 'SKILL')
    expect(t.sum(t.now({ hiddenMmr: 300 }), 'SKILL')).toBeGreaterThan(low)
    const off = kernel.actionDamage({
      attacker: { characterId: '1506', lightConeId: '23057', eidolon: 1, superimposition: 1, characterConditionals: t.me.attackerState(t.battle.enemies.ids[0]!).characterConditionals!, lightConeConditionals: { elationDefPen: false } },
      teammates: [],
      build,
      enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: false },
    })
    expect(t.sum(t.now(), 'UNIQUE') / t.sum(off, 'UNIQUE')).toBeGreaterThan(1.05)
    const ally = () => {
      t.clear()
      t.battle.member('ally').instance.actions.basic!.use()
      return t.dealt('BASIC', 'ally')
    }
    const before = ally()
    t.godmode()
    expect(ally() / before).toBeGreaterThan(1.1)
  })

  it('takes Punchline and Certified Banger past Fribbels\' sliders, and none at all', () => {
    const t = fight()
    expect(() => t.now({ certifiedBangerStacks: 1000, punchlineStacks: 1000 })).not.toThrow()
    expect(() => t.now({ certifiedBangerStacks: 0, certifiedBanger: false })).not.toThrow()
  })

  it('gets the light cone\'s SPD from Fribbels: 18% of her base 110', () => {
    const request = (lightConeId: string): DamageRequest => ({
      attacker: { characterId: '1506', lightConeId, eidolon: 0, superimposition: 1 },
      teammates: [],
      build,
      enemy: { count: 1, level: 95, maxToughness: 360, resistance: 0.2, elementalWeak: false },
    })
    const spd = (lightConeId: string) => kernel.actionDamage(request(lightConeId)).stats.SPD
    expect(spd('23057') - spd('20000')).toBeCloseTo(110 * 0.18, 4)
  })
})

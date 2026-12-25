import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle, CYRENE_KERNEL_ID } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo, UnitId } from '../../engine/events'
import { loadEnemyProfile } from '../../enemy/profile'
import { ArcadiaOfWovenDreams } from '../../equipment/arcadiaOfWovenDreams'
import { ToEvernightsStars } from '../../equipment/toEvernightsStars'
import { Evernight, eveyId, SKILL_CD_MODIFIER } from '../../kits/evernight'
import type { Kit } from '../../kits/kit'
import type { DamageResult, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Evernight through the real kernel: Fribbels knows every switch and injected buff the kit and her modules send, its own multiples
 * equal the text's, and the values the kit corrects (the Skill's CRIT DMG share, Trace B3, Cyrene's share) come out as the text says.
 */

const build: KernelBuild = {
  relicSet1: Sets.WorldRemakingDeliverer,
  relicSet2: Sets.WorldRemakingDeliverer,
  ornamentSet: Sets.ArcadiaOfWovenDreams,
  body: Stats.CR,
  feet: Stats.HP_P,
  planarSphere: Stats.Ice_DMG,
  linkRope: Stats.HP_P,
  // Enough CRIT Rate to cap it, so damage is proportional to (1 + CRIT DMG).
  substatRolls: { [Stats.CR]: 30 },
}
const allyBuild: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.IzumoGenseiAndTakamaDivineRealm,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.ATK_P]: 10 },
}
const profile = loadEnemyProfile('generic-moc')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const stub = (characterId: string, path: Kit['path']): Kit => ({
  characterId,
  path,
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

function setup(eidolon: number, options: { cyrene?: boolean, notStarted?: boolean } = {}) {
  const member = (key: string, kit: Kit, characterId: string, lightConeId: string, e: number, b: KernelBuild, baseSpd: number): MemberSetup => ({
    key,
    kit,
    eidolon: e,
    affinitiveEidolon: false,
    stats: { maxHp: 1e6, def: 1000, baseSpd },
    kernel: { unit: { characterId, lightConeId, eidolon: e, superimposition: 1 }, build: b },
  })
  const members = [
    { ...member('ev', Evernight, '1413', '23049', eidolon, build, 99), equipment: { lightCone: ToEvernightsStars, sets: [{ module: ArcadiaOfWovenDreams, pieces: 2 as const }] } },
    member('a', stub('1308', 'Nihility'), '1308', '23024', 0, allyBuild, 1),
  ]
  if (options.cyrene) members.push(member('cy', stub(CYRENE_KERNEL_ID, 'Remembrance'), CYRENE_KERNEL_ID, '23024', 0, allyBuild, 1))
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  if (!options.notStarted) for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
  const internals = battle as unknown as {
    priceWorld(attacker: unknown, enemy: UnitId, world: undefined): DamageResult
    memospriteMap: Map<string, { takeTurn(t: TurnInfo): void }>
  }
  const price = (who = 'ev') => internals.priceWorld(battle.member(who), battle.primary, undefined)
  const ev = battle.member('ev').instance
  return {
    battle,
    dealt,
    price,
    perUnit: (ability: string, who = 'ev') => {
      const h = price(who).hits[ability]![0]!
      return h.damage / h.scaling!
    },
    use: (name: 'basic' | 'skill' | 'ultimate') => ev.actions[name]!.use(),
    evey: () => internals.memospriteMap.get(eveyId('ev'))!.takeTurn({} as TurnInfo),
    q: (name: string) => ev.quantities![name]!(),
  }
}
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe("the multiples are Fribbels' own", () => {
  it.each([0, 3, 5])('Basic ATK, Ultimate and both of Evey\'s skills at E%i', (eidolon) => {
    const t = setup(eidolon)
    // Her Memosprite Skill first, while Memoria is still low.
    t.evey()
    const memoria = (t.q('memoria') as number) - (eidolon >= 2 ? 3 : 1)
    expect(memoria).toBeLessThan(16)
    near(t.dealt.at(-1)!.scaling, (eidolon >= 5 ? 0.55 : 0.5) + Math.floor(memoria / 4) * (eidolon >= 5 ? 0.11 : 0.1))
    expect(t.price().hits.MEMO_SKILL![0]!.scaling).toBeGreaterThan(0)
    t.use('basic')
    near(t.dealt.at(-1)!.scaling, t.price().hits.BASIC![0]!.scaling!)
    t.battle.party.setEnergy('ev', 240)
    t.use('ultimate')
    near(t.dealt.at(-1)!.scaling, t.price().hits.ULT![0]!.scaling!)
  })

  it.each([0, 5])('Dew asks 12%% (13.2%%) a Memoria, which Fribbels also has at 16, at E%i', (eidolon) => {
    const t = setup(eidolon)
    for (let i = 0; i < 8; i++) t.battle.party.consumeHp('ev', 1, 'ev')
    t.dealt.length = 0
    let fribbels = 0
    t.battle.timeline.bus.on('damageDealt', () => { fribbels = t.price().hits.MEMO_SKILL![0]!.scaling! })
    t.evey()
    const per = eidolon >= 5 ? 0.132 : 0.12
    near(fribbels, per * 16)
    const main = Math.max(...t.dealt.map((d) => d.scaling))
    near(main / per, Math.round(main / per))
  })
})

describe('the CRIT DMG the kit corrects', () => {
  /** Evey's price with the Skill buff up over the price with it down, everything else equal, and the CRIT DMG without it. */
  function skillRatio(options: { cyrene?: boolean, ode?: boolean }) {
    const t = setup(0, options)
    if (options.ode) t.battle.setCyreneEffect('ev', true, 'cy')
    t.use('skill')
    const up = t.perUnit('MEMO_SKILL')
    expect(t.price().stats.CR).toBeGreaterThanOrEqual(1)
    t.battle.timeline.modifiers.remove('ev', SKILL_CD_MODIFIER)
    const down = t.perUnit('MEMO_SKILL')
    return { ratio: up / down, cd: t.price().stats.CD }
  }

  it("the Skill gives Evey 24% of her CRIT DMG plus Trace B3's 5%, both only while it lasts", () => {
    const { ratio, cd } = skillRatio({})
    near(ratio, (1 + 1.24 * cd + 0.05) / (1 + cd))
  })

  it('with Cyrene in the team and the Ode not used: 24% and 15% (two Remembrance)', () => {
    const { ratio, cd } = skillRatio({ cyrene: true })
    near(ratio, (1 + 1.24 * cd + 0.15) / (1 + cd))
  })

  it('with the Ode used: 36% and 15%', () => {
    const { ratio, cd } = skillRatio({ cyrene: true, ode: true })
    near(ratio, (1 + 1.36 * cd + 0.15) / (1 + cd))
  })
})

describe('what reaches the team and what the modules supply', () => {
  it.each([[0, 0.3], [5, 0.33]] as const)("Darkest Riddle's vulnerability reaches an ally's hit at E%i", (eidolon, vuln) => {
    const t = setup(eidolon)
    const before = t.perUnit('BASIC', 'a')
    t.battle.party.setEnergy('ev', 240)
    t.use('ultimate')
    near(t.perUnit('BASIC', 'a') / before, 1 + vuln)
  })

  it("Noctis lets memosprite hits ignore DEF, and Arcadia counts the ally targets", () => {
    const t = setup(0)
    const before = t.perUnit('MEMO_SKILL')
    t.battle.performAction(eveyId('ev'), 'x', 'skill', () => {})
    expect(t.perUnit('MEMO_SKILL')).toBeGreaterThan(before)
    // Evernight, the ally and Evey are 3 ally targets.
    const three = t.perUnit('BASIC')
    t.battle.addMemosprite({ id: 'a.pet', owner: 'a', name: 'pet', maxHp: 1, baseAggro: 1, takeTurn: () => {} })
    // A fourth ally target takes the +12% away.
    expect(t.perUnit('BASIC')).toBeLessThan(three)
  })

  it('a whole run goes through', () => {
    const t = setup(6, { cyrene: true, notStarted: true })
    t.battle.setCyreneEffect('ev', true, 'cy')
    const result = t.battle.run()
    expect(result.damageByMember.ev).toBeGreaterThan(0)
  })
})

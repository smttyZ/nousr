import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { MomentOfVictory } from '../../equipment/momentOfVictory'
import { Gepard, gepardScalings, SHIELD_KEY } from '../../kits/gepard'
import type { Kit } from '../../kits/kit'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import { EXTRA_ABILITY, type DamageRequest, type KernelBuild, type KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Gepard through the real kernel: his Basic ATK, Skill and Frozen DMG are Fribbels' numbers for the same state, B3's ATK is in
 * them, his shield is the text's share of the kernel's DEF (as Fribbels' own shield hit), and the draft standard build loads.
 */

const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.InertSalsotto,
  body: Stats.DEF_P,
  feet: Stats.SPD,
  planarSphere: Stats.DEF_P,
  linkRope: Stats.DEF_P,
  substatRolls: { [Stats.DEF_P]: 6, [Stats.DEF]: 6, [Stats.SPD]: 6 },
}
const profile = loadEnemyProfile('generic-moc')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const unit = (eidolon: number): KernelUnit => ({ characterId: '1104', lightConeId: '23005', eidolon, superimposition: 1 })

const stub: Kit = {
  characterId: 'stub',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup(eidolon: number) {
  const members: MemberSetup[] = [
    {
      key: 'gep',
      kit: Gepard,
      eidolon,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 3000, baseSpd: 134 },
      kernel: { unit: unit(eidolon), build },
      equipment: { lightCone: MomentOfVictory, sets: [] },
    },
    {
      key: 'ally',
      kit: stub,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1_000_000, def: 1000, baseSpd: 110 },
      kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build },
    },
  ]
  const battle = new Battle({
    members,
    policy: [],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  return { battle, members, dealt, act: battle.member('gep').instance.actions }
}

function request(members: MemberSetup[], eidolon: number): DamageRequest {
  return {
    attacker: {
      ...members[0]!.kernel.unit,
      characterConditionals: { e4TeamResBuff: eidolon >= 4 },
      lightConeConditionals: { selfAttackedDefBuff: false },
    },
    teammates: [members[1]!.kernel.unit],
    build,
    extraHits: [{ id: 'gepard.frozen', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }],
    enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
  }
}

const sum = (dealt: EngineEvents['damageDealt'][], ability: string) =>
  dealt.filter((d) => d.ability === ability).reduce((total, d) => total + d.damage, 0)

describe('Gepard priced by Fribbels', () => {
  it.each([0, 3, 4, 5, 6])('E%i: Basic ATK, Skill, Frozen DMG and the Ultimate\'s shield', (eidolon) => {
    const { battle, members, dealt, act } = setup(eidolon)
    const s = gepardScalings(eidolon)
    const k = kernel.actionDamage(request(members, eidolon))

    act.basic!.use()
    expect(sum(dealt, 'BASIC')).toBeCloseTo(k.damage.BASIC!, 6)
    expect(k.hits.BASIC![0]!.scaling).toBeCloseTo(s.basic, 12)
    act.skill!.use()
    expect(sum(dealt, 'SKILL')).toBeCloseTo(k.damage.SKILL!, 6)
    expect(k.hits.SKILL![0]!.scaling).toBeCloseTo(s.skill, 12)

    dealt.length = 0
    battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 })
    expect(sum(dealt, EXTRA_ABILITY)).toBeCloseTo(s.frozen * k.hits[EXTRA_ABILITY]![0]!.damage, 6)

    battle.party.setEnergy('gep', 100)
    act.ultimate!.use()
    const shield = s.ultShield.defShare * k.stats.DEF + s.ultShield.flat
    expect(battle.party.shieldOf('ally', SHIELD_KEY)).toBeCloseTo(shield, 6)
    expect(k.hits.ULT_SHIELD![0]!.damage).toBeCloseTo(shield, 1)
  })

  it('B3: his ATK carries 35% of his DEF', () => {
    const { members } = setup(0)
    const r = request(members, 0)
    const without = kernel.actionDamage(r).stats
    const more = kernel.actionDamage({ ...r, injectedBuffs: [{ stat: 'DEF_PERCENT', value: 0.5, target: 'self', label: 't' }] }).stats
    expect(more.DEF).toBeGreaterThan(without.DEF + 100)
    expect(more.ATK - without.ATK).toBeCloseTo(0.35 * (more.DEF - without.DEF), 2)
  })
})

describe('the draft standard build', () => {
  it('loads, reaches 133.34 SPD and prices his Basic ATK', () => {
    const resolved = resolveStandardBuild(loadStandardBuild('1104', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(kernel.basicStats(unit(0), resolved.build).SPD).toBeGreaterThanOrEqual(133.34)
    expect(kernel.actionDamage({ attacker: unit(0), teammates: [], build: resolved.build }).damage.BASIC).toBeGreaterThan(0)
  })
})

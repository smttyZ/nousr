import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { lightConeWithoutBehaviour } from '../../equipment/equipment'
import { MemoriesOfThePast } from '../../equipment/memoriesOfThePast'
import { SigoniaTheUnclaimedDesolation } from '../../equipment/sigoniaTheUnclaimedDesolation'
import { SprightlyVonwacq } from '../../equipment/sprightlyVonwacq'
import { WatchmakerMasterOfDreamMachinations } from '../../equipment/watchmakerMasterOfDreamMachinations'
import type { Kit } from '../../kits/kit'
import { TrailblazerHarmony, TrailblazerHarmonyStelle } from '../../kits/trailblazerHarmony'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { ConditionalValues, DamageRequest, InjectedBuff, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Trailblazer (Harmony) through the real kernel: the switches give the text's numbers, a single action matches Fribbels'
 * own, the battle's Super Break matches the kernel's price, and the standard builds and equipment modules resolve.
 */

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const CONE = '21004'
const build: KernelBuild = {
  relicSet1: Sets.MusketeerOfWildWheat,
  relicSet2: Sets.MusketeerOfWildWheat,
  ornamentSet: Sets.SpaceSealingStation,
  body: Stats.HP_P,
  feet: Stats.SPD,
  planarSphere: Stats.HP_P,
  linkRope: Stats.BE,
  substatRolls: { [Stats.BE]: 10 },
}
const OFF: ConditionalValues = { backupDancer: false, superBreakDmg: false, teammateBeValue: 0 }

/** Pela's answer with Trailblazer behind her. */
const behind = (id: string, eidolon: number, conditionals: ConditionalValues = {}, injected: InjectedBuff[] = []) => {
  const request: DamageRequest = {
    attacker: { characterId: '1106', lightConeId: '20000', eidolon: 0, superimposition: 1 },
    teammates: [{ characterId: id, lightConeId: CONE, eidolon, superimposition: 1, characterConditionals: { ...OFF, ...conditionals } }],
    build,
    enemy: { weaknessBroken: true },
    superBreak: true,
    injectedBuffs: injected,
  }
  const r = kernel.actionDamage(request)
  return { be: r.stats.BE, superBreak: r.hits.SUPER_BREAK![0]!.damage, breakDmg: r.damage.BREAK! }
}

describe.each(['8005', '8006'])('what %s gives a teammate', (id) => {
  it('Backup Dancer: +30% Break Effect, 33% at E5', () => {
    expect(behind(id, 0, { backupDancer: true }).be - behind(id, 0).be).toBeCloseTo(0.3, 6)
    expect(behind(id, 5, { backupDancer: true }).be - behind(id, 5).be).toBeCloseTo(0.33, 6)
  })

  it('Fribbels\' E4 slider works at any eidolon, so the kit holds it at 0 and injects; the injection equals it', () => {
    const slider = behind(id, 0, { teammateBeValue: 2 })
    expect(slider.be - behind(id, 0).be).toBeCloseTo(0.3, 6)
    const injected = behind(id, 4, {}, (['BREAK_EFFECT', 'UNCONVERTIBLE_BREAK_EFFECT'] as const).map((stat) => ({ stat, value: 0.3, target: 'team' as const })))
    expect(injected.be).toBeCloseTo(slider.be, 9)
    expect(injected.superBreak).toBeCloseTo(slider.superBreak, 6)
  })

  it('leaves Super Break to the battle', () => {
    const on = behind(id, 0, { backupDancer: true })
    expect(on.superBreak / on.breakDmg).toBeCloseTo(behind(id, 0).superBreak / behind(id, 0).breakDmg, 9)
  })
})

const pela: Kit = {
  characterId: '1106',
  path: 'Nihility',
  element: 'Ice',
  maxEnergy: 110,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 30 }] })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const none = lightConeWithoutBehaviour({ id: '20000', name: 'x', reason: 'test' })

const tbMember = (kit: Kit, eidolon: number, spd = 121): MemberSetup => ({
  key: 'tb', kit, eidolon, affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: spd },
  kernel: { unit: { characterId: kit.characterId, lightConeId: CONE, eidolon, superimposition: 1 }, build },
  equipment: { lightCone: MemoriesOfThePast, sets: [{ module: SprightlyVonwacq, pieces: 2 }] },
})
const pelaMember: MemberSetup = {
  key: 'pela', kit: pela, eidolon: 0, affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: '1106', lightConeId: '20000', eidolon: 0, superimposition: 1 }, build },
  equipment: { lightCone: none, sets: [] },
}

const battleWith = (tb: MemberSetup, members: MemberSetup[] = [tb, pelaMember]) => {
  const battle = new Battle({
    members, policy: [], profile: { ...loadEnemyProfile('generic-moc'), toughness: 100_000 }, enemyCount: 1,
    weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const act = (who: string, what: string) => battle.member(who).instance.actions[what]!.use()
  return { battle, dealt, act }
}

describe.each([['8005', TrailblazerHarmony], ['8006', TrailblazerHarmonyStelle]] as const)('%s on herself', (id, kit) => {
  const own = (eidolon: number) =>
    kernel.actionDamage({
      attacker: { characterId: id, lightConeId: CONE, eidolon, superimposition: 1, characterConditionals: { backupDancer: false, superBreakDmg: false } },
      teammates: [],
      build,
    })

  it('a Basic ATK and a Skill on one enemy are exactly Fribbels\' own', () => {
    for (const eidolon of [0, 3, 5, 6]) {
      for (const [use, ability] of [['basic', 'BASIC'], ['skill', 'SKILL']] as const) {
        // Alone: a teammate with no kit would bring Fribbels' own default buffs.
        const tb = tbMember(kit, eidolon)
        const t = battleWith(tb, [tb])
        t.act('tb', use)
        const total = t.dealt.reduce((n, d) => n + d.damage, 0)
        expect(total / own(eidolon).damage[ability]!).toBeCloseTo(1, 9)
      }
    }
  })

  it('her Break Effect goes up 30% with Backup Dancer', () => {
    const t = battleWith(tbMember(kit, 0))
    const before = t.battle.combatStats('tb').BE
    t.battle.party.setEnergy('tb', 140)
    t.act('tb', 'ultimate')
    expect(t.battle.combatStats('tb').BE - before).toBeCloseTo(0.3, 6)
  })
})

describe('in a battle', () => {
  it('a teammate\'s attack on a broken enemy deals Super Break at 160% of the kernel\'s price with one enemy', () => {
    const t = battleWith(tbMember(TrailblazerHarmony, 0))
    t.battle.enemies.reduceToughness(t.battle.primary, 1e9)
    t.battle.party.setEnergy('tb', 140)
    t.act('tb', 'ultimate')
    t.act('pela', 'basic')
    const hit = t.dealt.find((d) => d.ability === 'SUPER_BREAK')!
    expect(hit.damage / behind('8005', 0, { backupDancer: true }).superBreak).toBeCloseTo(1.6, 6)
  })

  it('E4 gives a teammate 15% of her Break Effect through the real kernel', () => {
    const be = (eidolon: number) => {
      const t = battleWith(tbMember(TrailblazerHarmony, eidolon))
      t.battle.member('tb').instance.onBattleStart!({ techniques: false })
      return { pela: t.battle.combatStats('pela').BE, tb: t.battle.combatStats('tb').BE }
    }
    expect(be(4).pela - be(3).pela).toBeCloseTo(0.15 * be(4).tb, 6)
  })

  it('a full run, techniques and E6, with Watchmaker and Sigonia on: it runs', () => {
    const tb = tbMember(TrailblazerHarmony, 6)
    tb.equipment = {
      lightCone: MemoriesOfThePast,
      sets: [{ module: WatchmakerMasterOfDreamMachinations, pieces: 4 }, { module: SigoniaTheUnclaimedDesolation, pieces: 2 }],
    }
    tb.kernel = {
      ...tb.kernel,
      build: { ...build, relicSet1: Sets.WatchmakerMasterOfDreamMachinations, relicSet2: Sets.WatchmakerMasterOfDreamMachinations, ornamentSet: Sets.SigoniaTheUnclaimedDesolation },
    }
    const battle = new Battle({
      members: [tb, pelaMember],
      policy: [
        { unit: 'tb', use: 'ultimate', when: [] },
        { unit: 'tb', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
        { unit: 'tb', use: 'basic', when: [] },
        { unit: 'pela', use: 'basic', when: [] },
      ],
      profile: loadEnemyProfile('generic-moc'), enemyCount: 3, weaknesses: 'all', cycles: 5,
      start: { energy: 0.5, skillPoints: 3, techniques: true }, kernel,
    })
    const result = battle.run()
    expect(result.damageByAbility.pela!.SUPER_BREAK).toBeGreaterThan(0)
    expect(result.damageByAbility.tb!.SKILL).toBeGreaterThan(0)
    console.log('run', { total: result.totalDamage, byAbility: result.damageByAbility })
  })
})

describe.each(['8005', '8006'])('standard build %s', (id) => {
  it('resolves and reaches its SPD target', () => {
    const file = loadStandardBuild(id, 0)
    const { build: resolved } = resolveStandardBuild(file)
    const stats = kernel.basicStats({ characterId: id, lightConeId: CONE, eidolon: 0, superimposition: 1 }, resolved)
    expect(stats.SPD).toBeGreaterThanOrEqual(file.spdTarget.value as number)
    console.log('standard build', { SPD: stats.SPD, BE: stats.BE, HP: stats.HP, ERR: stats.ERR })
  })
})

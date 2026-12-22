import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { RutilantArena } from '../../equipment/rutilantArena'
import { ThusBurnsTheDawn } from '../../equipment/thusBurnsTheDawn'
import { WavestriderCaptain } from '../../equipment/wavestriderCaptain'
import { Phainon, phainonScalings } from '../../kits/phainon'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Phainon through the real kernel: what NouSR deals is what Fribbels prices for the state the text gives, with the switches
 * written here by hand. Actions are driven by hand.
 */
const build: KernelBuild = {
  relicSet1: Sets.WavestriderCaptain,
  relicSet2: Sets.WavestriderCaptain,
  ornamentSet: Sets.RutilantArena,
  body: Stats.CD,
  feet: Stats.ATK_P,
  planarSphere: Stats.Physical_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CD]: 10, [Stats.CR]: 10, [Stats.ATK_P]: 4 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1408', lightConeId: '23044', eidolon, superimposition: 1 })

interface State {
  transformed: boolean
  stacks: number
  blazingSun: boolean
  e1?: boolean
  set?: boolean
}

const request = (eidolon: number, state: State, enemies = 1): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      transformedState: state.transformed,
      enhancedSkillType: 0,
      atkBuffStacks: state.stacks,
      cdBuff: false,
      sustainDmgBuff: false,
      spdBuff: false,
      cyreneSpecialEffect: false,
      e1Buffs: state.e1 ?? false,
      e2ResPen: true,
      e6TrueDmg: false,
    },
    lightConeConditionals: { defPen: true, dmgBuff: state.blazingSun },
  },
  teammates: [],
  build,
  setConditionals: { [Sets.WavestriderCaptain]: state.set ?? false },
  enemy: { count: enemies, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!

const phainon = (eidolon: number, baseSpd = 106): MemberSetup => ({
  key: 'ph',
  kit: Phainon,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: { unit: unit(eidolon), build },
  equipment: { lightCone: ThusBurnsTheDawn, sets: [{ module: WavestriderCaptain, pieces: 4 }, { module: RutilantArena, pieces: 2 }] },
})

function battleOf(eidolon: number, enemies = 1) {
  const battle = new Battle({ members: [phainon(eidolon)], policy: [], profile, enemyCount: enemies, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.member('ph').instance.onBattleStart!({ techniques: false })
  const act = (name: string, ability: string) => {
    const before = dealt.length
    battle.member('ph').instance.actions[name]!.use()
    return dealt.slice(before).filter((d) => d.ability === ability).reduce((sum, d) => sum + d.damage, 0)
  }
  const transform = () => {
    while (!battle.member('ph').instance.actions.ultimate!.canUse()) {
      battle.gainSkillPoints(2)
      act('skill', 'SKILL')
    }
    battle.member('ph').instance.actions.ultimate!.use()
  }
  return { battle, act, transform, dealt }
}

describe('Phainon: Fribbels agrees with the kit text', () => {
  it('base SPD includes Thus Burns the Dawn\'s +12 (94 + 12)', () => {
    expect(kernel.basicStats(unit(0), build).baseSPD).toBeCloseTo(106, 9)
  })

  for (const eidolon of [0, 3, 5, 6]) {
    it(`E${eidolon}: multiples`, () => {
      const s = phainonScalings(eidolon)
      const normal = request(eidolon, { transformed: false, stacks: 1, blazingSun: false })
      const khaslana = request(eidolon, { transformed: true, stacks: 1, blazingSun: true })
      expect(hit(normal, 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(normal, 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(khaslana, 'BASIC').scaling).toBeCloseTo(s.enhancedBasic, 12)
      expect(hit(khaslana, 'SKILL').scaling).toBeCloseTo(16 * s.stardeathBounce + s.stardeathAoe, 12)
      expect(hit(khaslana, 'FUA').scaling).toBeCloseTo(s.counterAoe + 4 * s.counterBounce, 12)
      expect(hit(khaslana, 'ULT').scaling).toBeCloseTo(s.final, 12)
    })
  }
})

describe('Phainon through the real kernel', () => {
  for (const eidolon of [0, 2, 6]) {
    it(`E${eidolon}: Skill, then Khaslana's Basic, Stardeath and Calamity's Counter, one enemy`, () => {
      const t = battleOf(eidolon)
      expect(t.act('skill', 'SKILL')).toBeCloseTo(hit(request(eidolon, { transformed: false, stacks: 1, blazingSun: false }), 'SKILL').damage, 6)
      t.transform()
      const state: State = { transformed: true, stacks: 1, blazingSun: true, e1: eidolon >= 1 }
      expect(t.act('basic', 'BASIC')).toBeCloseTo(hit(request(eidolon, state), 'BASIC').damage, 6)
      expect(t.act('skill', 'SKILL')).toBeCloseTo(hit(request(eidolon, state), 'SKILL').damage, 6)
      // Calamity, then the one enemy's turn: Soulscorch 2 (6 at E4 and up), the Counter's multiple x(1 + 0.2 x stacks).
      t.act('calamity', 'FUA')
      const before = t.dealt.length
      t.battle.timeline.bus.emit('turnEnd', { unit: 'enemy1', serial: 999, index: 1, at: 0, cycle: 1 })
      const counter = t.dealt.slice(before).filter((d) => d.ability === 'FUA').reduce((a, d) => a + d.damage, 0)
      const stacks = 2 + (eidolon >= 4 ? 4 : 0)
      // By now Khaslana's hits have taken the whole toughness bar, so the enemy is broken (x1.0 instead of x0.9).
      const broken = request(eidolon, state)
      broken.enemy!.weaknessBroken = true
      expect(counter).toBeCloseTo(hit(broken, 'FUA').damage * (1 + 0.2 * stacks), 6)
    })
  }

  it('the final hit is priced as Khaslana\'s Ultimate, and the next Skill as Phainon with ATK stack 2', () => {
    const t = battleOf(0)
    t.transform()
    const run = (t.battle as unknown as { takeTurn(x: unknown): void }).takeTurn.bind(t.battle)
    t.battle.timeline.suspend('enemy1')
    // The test has no policy: the extra turns do nothing, only the summon's turns are run.
    for (let i = 0; i < 20 && t.dealt.every((d) => d.ability !== 'ULT'); i++) {
      t.battle.timeline.step((turn) => {
        if (turn.unit === 'ph.khaslana') run(turn)
      })
    }
    const final = t.dealt.filter((d) => d.ability === 'ULT').reduce((a, d) => a + d.damage, 0)
    expect(final).toBeCloseTo(hit(request(0, { transformed: true, stacks: 1, blazingSun: true }), 'ULT').damage, 6)
    t.battle.gainSkillPoints(2)
    const after = t.act('skill', 'SKILL')
    const expected = request(0, { transformed: false, stacks: 2, blazingSun: true })
    expected.attacker.characterConditionals!.spdBuff = true
    expect(after).toBeCloseTo(hit(expected, 'SKILL').damage, 6)
  })

  it('three enemies: Stardeath\'s total is Fribbels\' per-enemy hit times three', () => {
    const t = battleOf(0, 3)
    t.transform()
    const state: State = { transformed: true, stacks: 1, blazingSun: true }
    expect(t.act('skill', 'SKILL')).toBeCloseTo(3 * hit(request(0, state, 3), 'SKILL').damage, 6)
  })
})

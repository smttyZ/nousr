import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { BoneCollectionsSereneDemesne } from '../../equipment/boneCollectionsSereneDemesne'
import { FlameOfBloodBlazeMyPath } from '../../equipment/flameOfBloodBlazeMyPath'
import { ScholarLostInErudition } from '../../equipment/scholarLostInErudition'
import { Mydei, mydeiScalings } from '../../kits/mydei'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Mydei through the real kernel: what NouSR deals is what Fribbels prices for the state the text gives, with the switches
 * written here by hand. Actions are driven by hand.
 */
const build: KernelBuild = {
  relicSet1: Sets.ScholarLostInErudition,
  relicSet2: Sets.ScholarLostInErudition,
  ornamentSet: Sets.BoneCollectionsSereneDemesne,
  body: Stats.CD,
  feet: Stats.HP_P,
  planarSphere: Stats.Imaginary_DMG,
  linkRope: Stats.HP_P,
  substatRolls: { [Stats.CD]: 12, [Stats.CR]: 10, [Stats.HP_P]: 2 },
}
const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number) => ({ characterId: '1404', lightConeId: '23039', eidolon, superimposition: 1 })

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

interface State {
  vendetta: boolean
  /** Fribbels' menu: 0 Skill, 1 Kingslayer, 2 Godslayer. */
  skill?: 0 | 1 | 2
  /** The light cone's boost: on for a Skill or Ultimate. */
  cone?: boolean
  /** Scholar's buffed Skill after an Ultimate. */
  scholar?: boolean
  critRate?: number
  cyrene?: boolean
}

const request = (eidolon: number, state: State): DamageRequest => ({
  attacker: {
    ...unit(eidolon),
    characterConditionals: {
      skillEnhances: state.skill ?? 0,
      vendettaState: state.vendetta,
      hpToCrConversion: false,
      cyreneSpecialEffect: state.cyrene ?? false,
      e1EnhancedSkillBuff: true,
      e2DefPen: true,
      e4CdBuff: state.vendetta,
    },
    lightConeConditionals: { skillUltDmgBoost: state.cone ?? false },
  },
  teammates: [],
  build,
  setConditionals: { [Sets.ScholarLostInErudition]: state.scholar ?? false },
  ...(state.critRate !== undefined && state.critRate > 0 && {
    injectedBuffs: [{ stat: 'CRIT_RATE', value: state.critRate, target: 'self', label: 'B3' }],
  }),
  enemy: { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
})
const hit = (r: DamageRequest, ability: string) => kernel.actionDamage(r).hits[ability]![0]!
const critOf = (hp: number) => 0.012 * Math.floor(Math.min(4000, Math.max(0, hp - 4000)) / 100)

const mydei = (eidolon: number): MemberSetup => {
  const basic = kernel.basicStats(unit(eidolon), build)
  const combat = kernel.actionDamage(request(eidolon, { vendetta: false })).stats
  return {
    key: 'm',
    kit: Mydei,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: combat.HP, def: combat.DEF, baseSpd: basic.SPD },
    kernel: { unit: unit(eidolon), build },
    equipment: {
      lightCone: FlameOfBloodBlazeMyPath,
      sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: BoneCollectionsSereneDemesne, pieces: 2 }],
    },
  }
}

function battleOf(eidolon: number) {
  const battle = new Battle({
    members: [mydei(eidolon)], policy: [], profile, enemyCount: 1, weaknesses: 'all', cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false }, kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.member('m').instance.onBattleStart!({ techniques: false })
  const act = (name: string, ability: string) => {
    const before = dealt.length
    battle.member('m').instance.actions[name]!.use()
    return dealt.slice(before).filter((d) => d.ability === ability).reduce((sum, d) => sum + d.damage, 0)
  }
  const ult = () => {
    battle.party.setEnergy('m', 160)
    return act('ultimate', 'ULT')
  }
  /** Enemy damage for `share` of Max HP with HP topped up first and after, then the enemy's turn ends. */
  const hurt = (share: number) => {
    battle.party.gainHp('m', battle.party.get('m').maxHp)
    battle.party.takeDamage('m', share * battle.party.get('m').maxHp, 'enemy1')
    battle.party.gainHp('m', battle.party.get('m').maxHp)
    battle.timeline.bus.emit('turnEnd', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 })
  }
  const fury = () => battle.member('m').instance.quantities!.vendetta!() as boolean
  const enter = () => {
    for (let i = 0; i < 5 && !fury(); i++) hurt(0.3)
  }
  const godslayer = () => {
    for (let i = 0; i < 9 && battle.timeline.pendingExtraTurns().length === 0; i++) hurt(0.3)
    let damage = 0
    battle.timeline.step(() => {
      damage = act('skill', 'SKILL')
    })
    return damage
  }
  return { battle, act, ult, hurt, enter, fury, godslayer }
}

describe('Mydei: Fribbels\' hits agree with the kit text', () => {
  for (const eidolon of [0, 1, 3, 5]) {
    it(`E${eidolon}: multiples`, () => {
      const s = mydeiScalings(eidolon)
      expect(hit(request(eidolon, { vendetta: false }), 'BASIC').scaling).toBeCloseTo(s.basic, 12)
      expect(hit(request(eidolon, { vendetta: false }), 'SKILL').scaling).toBeCloseTo(s.skill, 12)
      expect(hit(request(eidolon, { vendetta: true, skill: 1 }), 'SKILL').scaling).toBeCloseTo(s.kingslayer, 12)
      expect(hit(request(eidolon, { vendetta: true, skill: 2 }), 'SKILL').scaling).toBeCloseTo(s.godslayer + (eidolon >= 1 ? 0.3 : 0), 12)
      expect(hit(request(eidolon, { vendetta: false }), 'ULT').scaling).toBeCloseTo(s.ult, 12)
    })
  }

  it('Vendetta: Max HP +50% of the Max HP, DEF 0', () => {
    const off = kernel.actionDamage(request(0, { vendetta: false })).stats
    const on = kernel.actionDamage(request(0, { vendetta: true })).stats
    expect(on.DEF).toBe(0)
    expect(on.HP / off.HP).toBeGreaterThan(1.45)
  })
})

describe('Mydei through the real kernel', () => {
  for (const eidolon of [0, 2, 6]) {
    it(`E${eidolon}: Basic, Skill, Ultimate, Kingslayer, Godslayer`, () => {
      const t = battleOf(eidolon)
      const critRate = critOf(kernel.actionDamage(request(eidolon, { vendetta: false })).stats.HP)
      expect(critRate).toBeGreaterThan(0)
      // E6 starts in Vendetta, which has no Basic ATK or ordinary Skill.
      if (eidolon < 6) {
        expect(t.act('basic', 'BASIC')).toBeCloseTo(hit(request(eidolon, { vendetta: false, critRate }), 'BASIC').damage, 6)
        expect(t.act('skill', 'SKILL')).toBeCloseTo(hit(request(eidolon, { vendetta: false, cone: true, critRate }), 'SKILL').damage, 6)
        expect(t.ult()).toBeCloseTo(hit(request(eidolon, { vendetta: false, cone: true, critRate }), 'ULT').damage, 6)
      } else {
        t.ult()
      }
      t.enter()
      expect(t.fury()).toBe(true)
      expect(t.act('skill', 'SKILL')).toBeCloseTo(hit(request(eidolon, { vendetta: true, skill: 1, cone: true, scholar: true, critRate }), 'SKILL').damage, 6)
      expect(t.godslayer()).toBeCloseTo(hit(request(eidolon, { vendetta: true, skill: 2, cone: true, critRate }), 'SKILL').damage, 6)
    })
  }

  it('party Max HP and DEF follow Vendetta', () => {
    const t = battleOf(0)
    const before = t.battle.party.get('m').maxHp
    t.enter()
    expect(t.battle.party.get('m').maxHp).toBeCloseTo(t.battle.combatStats('m').HP, 6)
    expect(t.battle.party.get('m').maxHp).toBeGreaterThan(before * 1.45)
    expect(t.battle.party.get('m').def).toBe(0)
  })
})

describe('Mydei in a whole run, real kernel', () => {
  it('three cycles with Skill and Ultimate rules use Kingslayer and Godslayer', () => {
    const battle = new Battle({
      members: [mydei(0)],
      policy: [{ unit: 'm', use: 'ultimate', when: [] }, { unit: 'm', use: 'skill', when: [] }],
      profile, enemyCount: 3, weaknesses: 'all', cycles: 3, start: { energy: 0.5, skillPoints: 3, techniques: true }, kernel,
    })
    const names: string[] = []
    battle.timeline.bus.on('actionUsed', (a) => names.push(a.action))
    battle.run()
    expect(names).toContain('vendetta')
    expect(names).toContain('kingslayer')
    expect(names).toContain('godslayer')
  })

  it('Cyrene\'s Ode raises CRIT DMG only when the kit switches it on', () => {
    const cyrene = { characterId: '1415', lightConeId: '23052', eidolon: 0, superimposition: 1 }
    const godslayer = (on: boolean) =>
      hit({ ...request(0, { vendetta: true, skill: 2, cyrene: on }), teammates: [cyrene] }, 'SKILL').damage
    expect(godslayer(true)).toBeGreaterThan(godslayer(false) * 1.3)
  })
})

describe('Mydei standard build', () => {
  it('loads, resolves and can be priced', () => {
    const file = loadStandardBuild('1404', 0)
    expect(file.name).toBe('Mydei')
    const resolved = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit(0), b).SPD }).build
    expect(hit({ ...request(0, { vendetta: true, skill: 2 }), build: resolved }, 'SKILL').damage).toBeGreaterThan(0)
  })
})

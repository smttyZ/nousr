import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import type { EngineEvents, TurnInfo } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { E4_ATK, HOT, Lynx, lynxScalings, RESPONSE } from './lynx'

const profile = { ...loadEnemyProfile('generic-moc'), atk: 0 }
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const BASE_HP = 10_000
const SKILL = 1520
const ULT = 1710
const HOT_HEAL = 456
const EXTRA = 0.045 * BASE_HP + 120

/** Fribbels' Survival Response as far as these tests need it: her own on herself, the slider's value on a teammate. */
function recording(baseHp: number) {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      const heal = (amount: number) => [{ damage: amount, output: 'HEAL' as const }]
      let hp = baseHp
      const own = request.attacker.characterId === '1110'
      const lynx = own ? request.attacker : request.teammates.find((t) => t.characterId === '1110')
      if (lynx?.characterConditionals?.skillBuff) {
        const value = own ? baseHp : (lynx.characterConditionals.teammateHPValue as number)
        hp += (0.075 + (lynx.eidolon >= 6 ? 0.06 : 0)) * value + 200
      }
      for (const b of request.injectedBuffs ?? []) if (b.stat === 'HP') hp += b.value
      return fakeResult(
        { BASIC: hit, BREAK: hit, SKILL_HEAL: heal(SKILL), ULT_HEAL: heal(ULT), TALENT_HEAL: heal(HOT_HEAL) },
        { ...ZERO_STATS, HP: hp },
      )
    },
  }
  return { kernel, requests }
}

const ally = (path: Path): Kit => ({
  characterId: 'ally',
  path,
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: { idle: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'idle', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, kit: Kit, eidolon: number, maxHp: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp, def: 1000, baseSpd: 1 },
  kernel: { unit: { characterId: kit.characterId === 'ally' ? key : kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

function setup(options: { eidolon?: number, techniques?: boolean, levels?: LevelView, baseHp?: number } = {}) {
  const baseHp = options.baseHp ?? BASE_HP
  const { kernel, requests } = recording(baseHp)
  const battle = new Battle({
    members: [
      member('lynx', Lynx, options.eidolon ?? 0, baseHp, options.levels),
      member('tank', ally('Preservation'), 0, baseHp),
      member('b', ally('Harmony'), 0, baseHp),
    ],
    policy: [{ unit: 'lynx', use: 'basic', when: [] }, { unit: 'tank', use: 'idle', when: [] }, { unit: 'b', use: 'idle', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 20,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
  })
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('healed', (h) => healed.push(h))
  const lynx = battle.member('lynx')
  if (options.techniques) lynx.instance.onBattleStart!({ techniques: true })
  const use = (action: 'basic' | 'skill' | 'ultimate', target?: string) => lynx.instance.actions[action]!.use(target)
  const ult = () => {
    battle.party.setEnergy('lynx', 100)
    use('ultimate')
  }
  const hp = (who: string) => battle.party.get(who).hp
  const maxHp = (who: string) => battle.party.get(who).maxHp
  const hurt = (who: string, amount: number) => battle.party.takeDamage(who, amount, 'enemy1')
  const has = (who: string, id: string) => battle.timeline.modifiers.has(who, id)
  const injected = (who: string) => lynx.instance.teammateState(battle.member(who), 'enemy1').injectedBuffs ?? []
  const stepUntil = (unit: string, during?: () => void): TurnInfo => {
    for (let i = 0; i < 2000; i++) {
      let seen: TurnInfo | undefined
      battle.timeline.step((turn) => {
        seen = turn
        if (turn.unit === unit) during?.()
        ;(battle as unknown as { takeTurn(t: TurnInfo): void }).takeTurn(turn)
      })
      if (seen?.unit === unit) return seen
    }
    throw new Error(`${unit} took no turn`)
  }
  return { battle, requests, healed, lynx, use, ult, hp, maxHp, hurt, has, injected, stepUntil }
}

describe('Lynx', () => {
  it('has the numbers of the text; Basic ATK gives 1 Skill Point and 20 energy', () => {
    expect(lynxScalings(0)).toEqual({ basic: 0.5, buff: { pct: 0.075, flat: 200 }, extraHot: { pct: 0.045, flat: 120 } })
    expect(lynxScalings(3)).toMatchObject({ basic: 0.55, buff: { pct: 0.08, flat: 222.5 } })
    expect(lynxScalings(5).extraHot).toEqual({ pct: 0.048, flat: 133.5 })
    const t = setup()
    t.use('basic')
    expect(t.battle.skillPoints).toBe(6 > t.battle.maxSkillPoints ? t.battle.maxSkillPoints : 6)
    expect(t.battle.party.get('lynx').energy).toBeCloseTo(20, 9)
  })

  it('Skill: Max HP up by her Max HP, a heal, the continuous heal, -1 SP, +30 energy', () => {
    const t = setup()
    t.hurt('b', 8000)
    t.use('skill', 'b')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get('lynx').energy).toBeCloseTo(30, 9)
    expect(t.maxHp('b')).toBeCloseTo(BASE_HP + 0.075 * BASE_HP + 200, 6)
    expect(t.hp('b')).toBeCloseTo(2000 + SKILL, 6)
    expect(t.has('b', HOT)).toBe(true)
    expect(t.lynx.instance.teammateState(t.battle.member('b'), 'enemy1').characterConditionals).toEqual({ skillBuff: true, teammateHPValue: BASE_HP })
    expect(t.lynx.instance.teammateState(t.battle.member('tank'), 'enemy1').characterConditionals).toMatchObject({ skillBuff: false })
    expect(() => t.use('skill')).toThrow(/target/)
  })

  it('on herself the slider is not used: Fribbels converts her own stats', () => {
    const t = setup()
    t.use('skill', 'lynx')
    expect(t.lynx.instance.attackerState('enemy1').characterConditionals).toEqual({ skillBuff: true })
    expect(t.maxHp('lynx')).toBeCloseTo(BASE_HP * 1.075 + 200, 6)
  })

  it('a Destruction or Preservation target draws far more aggro, others none', () => {
    const t = setup()
    const before = t.battle.party.aggro('tank')
    t.use('skill', 'tank')
    expect(t.battle.party.aggro('tank')).toBeCloseTo(before * 6, 6)
    const harmony = t.battle.party.aggro('b')
    t.use('skill', 'b')
    expect(t.battle.party.aggro('b')).toBe(harmony)
    t.stepUntil('tank')
    t.stepUntil('tank')
    expect(t.battle.party.aggro('tank')).toBeCloseTo(before, 6)
  })

  it('Survival Response lasts 2 of the holder\'s turns, counted at their end', () => {
    const t = setup()
    t.use('skill', 'b')
    t.stepUntil('b')
    expect(t.has('b', RESPONSE)).toBe(true)
    let during = false
    t.stepUntil('b', () => {
      during = t.has('b', RESPONSE)
    })
    expect(during).toBe(true)
    expect(t.has('b', RESPONSE)).toBe(false)
    expect(t.maxHp('b')).toBeCloseTo(BASE_HP, 6)
    expect(t.lynx.instance.teammateState(t.battle.member('b'), 'enemy1').characterConditionals).toMatchObject({ skillBuff: false, teammateHPValue: 0 })
  })

  it('the continuous heal runs at the start of the holder\'s turn: 3 times with B3, 2 without, more under Survival Response', () => {
    const table = loadLevelTable('1110', 0)!
    const max = maxLevels(table, 0)
    const noB3 = new LevelView(table, { ...max, majorTraces: [true, true, false] }, 0)
    for (const [levels, times] of [[undefined, 3], [noB3, 2]] as const) {
      const t = setup({ ...(levels && { levels }) })
      t.ult()
      t.hurt('b', 9000)
      const before = t.healed.length
      for (let i = 0; i < 4; i++) t.stepUntil('b')
      expect(t.healed.slice(before).filter((h) => h.unit === 'b')).toHaveLength(times)
    }
    const t = setup()
    t.use('skill', 'b')
    t.hurt('b', 9000)
    const before = t.hp('b')
    t.stepUntil('b')
    expect(t.hp('b') - before).toBeCloseTo(HOT_HEAL + EXTRA, 6)
  })

  it('Ultimate: 100 energy then 5, heals all and gives all the continuous heal', () => {
    const t = setup()
    for (const u of ['lynx', 'tank', 'b']) t.hurt(u, 5000)
    t.ult()
    for (const u of ['lynx', 'tank', 'b']) {
      expect(t.hp(u)).toBeCloseTo(5000 + ULT, 6)
      expect(t.has(u, HOT)).toBe(true)
    }
    expect(t.battle.party.get('lynx').energy).toBeCloseTo(5, 9)
  })

  it('B1: 2 energy when a holder is attacked, at the chance; nothing without the trace or the buff', () => {
    const table = loadLevelTable('1110', 0)!
    const max = maxLevels(table, 0)
    const noB1 = new LevelView(table, { ...max, majorTraces: [false, true, true] }, 0)
    for (const [levels, gain] of [[undefined, 0.5], [noB1, 0]] as const) {
      const t = setup({ ...(levels && { levels }) })
      t.use('skill', 'b')
      const before = t.battle.party.get('lynx').energy
      const hit = (unit: string) => t.battle.timeline.bus.emit('allyHit', { unit, enemy: 'enemy1', attack: profile.pattern[0]!.id, hits: 0.25, damage: 0 })
      hit('b')
      hit('tank')
      expect(t.battle.party.get('lynx').energy - before).toBeCloseTo(gain, 9)
    }
  })

  it('E1: +20% Outgoing Healing on an ally at 50% or less, the continuous heal too', () => {
    const t = setup({ eidolon: 1 })
    t.hurt('b', 5000)
    t.hurt('tank', 4000)
    t.ult()
    expect(t.hp('b')).toBeCloseTo(5000 + ULT * 1.2, 6)
    expect(t.hp('tank')).toBeCloseTo(6000 + ULT, 6)
    t.hurt('b', 4000)
    const before = t.hp('b')
    t.stepUntil('b')
    expect(t.hp('b') - before).toBeCloseTo(HOT_HEAL * 1.2, 6)
  })

  it('E4: ATK for 1 turn of the target; afterwards the kit cancels what Fribbels still gives', () => {
    const t = setup({ eidolon: 4 })
    t.use('skill', 'b')
    expect(t.has('b', E4_ATK)).toBe(true)
    expect(t.injected('b').filter((x) => x.stat === 'ATK')).toEqual([])
    t.stepUntil('b')
    expect(t.has('b', E4_ATK)).toBe(false)
    expect(t.has('b', RESPONSE)).toBe(true)
    expect(t.injected('b').filter((x) => x.stat === 'ATK')).toMatchObject([{ value: -0.03 * BASE_HP, target: 'team' }])
    expect(setup().injected('b')).toEqual([])
  })

  it('above the slider\'s 10,000 the rest is injected', () => {
    const t = setup({ eidolon: 4, baseHp: 12_000 })
    t.use('skill', 'b')
    expect(t.lynx.instance.teammateState(t.battle.member('b'), 'enemy1').characterConditionals).toMatchObject({ teammateHPValue: 10_000 })
    expect(t.injected('b')).toMatchObject([{ stat: 'HP', value: 0.08 * 2000 }, { stat: 'ATK', value: 0.03 * 2000 }])
    // The fake kernel prices the slider at 7.5% + 200; the injected 160 comes on top.
    expect(t.maxHp('b')).toBeCloseTo(12_000 + 0.075 * 10_000 + 200 + 160, 6)
  })

  it('E6: 6% of her Max HP more', () => {
    const t = setup({ eidolon: 6 })
    t.use('skill', 'b')
    expect(t.maxHp('b')).toBeCloseTo(BASE_HP * (1 + 0.075 + 0.06) + 200, 6)
  })

  it('technique: the continuous heal on everyone at the start', () => {
    const t = setup({ techniques: true })
    for (const u of ['lynx', 'tank', 'b']) expect(t.has(u, HOT)).toBe(true)
    expect(setup().has('b', HOT)).toBe(false)
  })

  it('countdowns: the continuous heal is gone after the last heal at turn start, E4 ATK lasts through the turn', () => {
    const across = (t: ReturnType<typeof setup>, unit: string, n: number, present: () => boolean) => {
      const seen: boolean[] = []
      for (let i = 0; i < n; i++) t.stepUntil(unit, () => seen.push(present()))
      return seen
    }
    const hot = setup()
    hot.use('skill', 'b')
    expect(across(hot, 'b', 3, () => hot.has('b', HOT))).toEqual([true, true, false])

    const atk = setup({ eidolon: 4 })
    atk.use('skill', 'b')
    expect(across(atk, 'b', 1, () => atk.has('b', E4_ATK))).toEqual([true])
  })
})

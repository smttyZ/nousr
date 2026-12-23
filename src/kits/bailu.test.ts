import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { Bailu, bailuScalings, E2_BUFF, INVIGORATION } from './bailu'
import type { Kit } from './kit'

const profile = { ...loadEnemyProfile('generic-moc'), atk: 0 }
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const BASE_HP = 10_000
/** The kernel's heal amounts at the maximum level. */
const SKILL = 1482
const ULT = 1710
const TALENT = 684
const REVIVE = 0.18 * BASE_HP + 480

function recording() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      const heal = (amount: number) => [{ damage: amount, output: 'HEAL' as const }]
      const percent = (request.injectedBuffs ?? []).filter((b) => b.stat === 'HP_PERCENT').reduce((n, b) => n + b.value, 0)
      return fakeResult(
        { BASIC: hit, BREAK: hit, SKILL_HEAL: heal(SKILL), ULT_HEAL: heal(ULT), TALENT_HEAL: heal(TALENT) },
        { ...ZERO_STATS, HP: BASE_HP * (1 + percent) },
      )
    },
  }
  return { kernel, requests }
}

const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: { idle: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'idle', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, kit: Kit, eidolon: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: BASE_HP, def: 1000, baseSpd: 1 },
  kernel: { unit: { characterId: kit.characterId === 'ally' ? key : kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

function setup(options: { eidolon?: number, enemyCount?: number, techniques?: boolean, levels?: LevelView } = {}) {
  const { kernel, requests } = recording()
  const battle = new Battle({
    members: [member('bai', Bailu, options.eidolon ?? 0, options.levels), member('a', ally, 0), member('b', ally, 0)],
    policy: [{ unit: 'bai', use: 'basic', when: [] }, { unit: 'a', use: 'idle', when: [] }, { unit: 'b', use: 'idle', when: [] }],
    profile,
    enemyCount: options.enemyCount ?? 1,
    weaknesses: 'all',
    cycles: 20,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('healed', (h) => healed.push(h))
  const bai = battle.member('bai')
  if (options.techniques) bai.instance.onBattleStart!({ techniques: true })
  const use = (action: 'basic' | 'skill' | 'ultimate', target?: string) => bai.instance.actions[action]!.use(target)
  const ult = () => {
    battle.party.setEnergy('bai', 100)
    use('ultimate')
  }
  const revives = () => bai.instance.quantities!.revives!()
  const hp = (who: string) => battle.party.get(who).hp
  const maxHp = (who: string) => battle.party.get(who).maxHp
  const hurt = (who: string, amount: number) => battle.party.takeDamage(who, amount, 'enemy1')
  const has = (who: string) => battle.timeline.modifiers.has(who, INVIGORATION)
  const hit = (who: string, hits = 1) =>
    battle.timeline.bus.emit('allyHit', { unit: who, enemy: 'enemy1', attack: profile.pattern[0]!.id, hits, damage: 0 })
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
  return { battle, requests, healed, bai, use, ult, revives, hp, maxHp, hurt, has, hit, stepUntil }
}

describe('Bailu', () => {
  it('Basic ATK: 100% (110% at E5), +1 Skill Point, +20 energy', () => {
    expect([bailuScalings(0).basic, bailuScalings(5).basic]).toEqual([1, 1.1])
    const t = setup()
    t.use('basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get('bai').energy).toBeCloseTo(20, 9)
  })

  it('Skill: the target, then two random heals at 85% and 72.25%, split over the allies', () => {
    const t = setup()
    for (const u of ['bai', 'a', 'b']) t.hurt(u, 8000)
    t.use('skill', 'a')
    const share = (SKILL * 0.85 + SKILL * 0.85 * 0.85) / 3
    expect(t.hp('a')).toBeCloseTo(2000 + SKILL + share, 6)
    expect(t.hp('b')).toBeCloseTo(2000 + share, 6)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.party.get('bai').energy).toBeCloseTo(30, 9)
    expect(() => t.use('skill')).toThrow(/target/)
  })

  it('Ultimate: 100 energy then 5, heals all, Invigoration on all', () => {
    const t = setup()
    for (const u of ['bai', 'a', 'b']) t.hurt(u, 5000)
    t.ult()
    for (const u of ['bai', 'a', 'b']) {
      expect(t.hp(u)).toBeCloseTo(5000 + ULT, 6)
      expect(t.has(u)).toBe(true)
    }
    expect(t.battle.party.get('bai').energy).toBeCloseTo(5, 9)
  })

  it('Invigoration: 2 of the holder\'s turns, the one it went on counted; a second Ultimate adds one', () => {
    const t = setup()
    t.stepUntil('a', () => t.ult())
    expect(t.has('a')).toBe(true)
    t.stepUntil('a')
    expect(t.has('a')).toBe(false)

    const again = setup()
    again.ult()
    again.ult()
    again.stepUntil('a')
    again.stepUntil('a')
    expect(again.has('a')).toBe(true)
    again.stepUntil('a')
    expect(again.has('a')).toBe(false)
  })

  it('heals a holder that is attacked, 3 times with B2 and 2 without, and a re-application keeps what was used', () => {
    const table = loadLevelTable('1211', 0)!
    const max = maxLevels(table, 0)
    const noB2 = new LevelView(table, { ...max, majorTraces: [true, false, true] }, 0)
    for (const [levels, times] of [[undefined, 3], [noB2, 2]] as const) {
      const t = setup({ ...(levels && { levels }) })
      t.ult()
      t.hurt('a', 9000)
      for (let i = 0; i < 5; i++) {
        t.hit('a')
        if (i === 0) t.ult()
      }
      expect(t.healed.filter((h) => h.unit === 'a' && Math.abs(h.amount + h.overheal - TALENT) < 1e-6)).toHaveLength(times)
    }
  })

  it('counts a chance to be attacked as that chance of a trigger', () => {
    const t = setup()
    t.ult()
    t.hurt('a', 9000)
    const before = t.hp('a')
    t.hit('a', 0.25)
    expect(t.hp('a') - before).toBeCloseTo(TALENT * 0.25, 6)
  })

  it('B3: Invigorated allies take 10% less; it goes with Invigoration', () => {
    const t = setup()
    t.ult()
    expect(t.battle.party.damageTakenMultiplier('a')).toBeCloseTo(0.9, 9)
    expect(t.bai.instance.attackerState('enemy1').characterConditionals).toMatchObject({ talentDmgReductionBuff: true, healingMaxHpBuff: false })
    t.stepUntil('a')
    t.stepUntil('a')
    expect(t.battle.party.damageTakenMultiplier('a')).toBe(1)
  })

  it('B1: a heal over Max HP raises it 10% for 2 turns, at the chance the heal happened', () => {
    const t = setup()
    t.use('skill', 'a')
    expect(t.maxHp('a')).toBeCloseTo(11_000, 6)
    // b only got the random heals: a third each.
    expect(t.maxHp('b')).toBeCloseTo(BASE_HP * (1 + 0.1 * (1 - (2 / 3) ** 2)), 6)
    expect(t.bai.instance.teammateState(t.battle.member('a'), 'enemy1').injectedBuffs).toEqual([
      { stat: 'HP_PERCENT', value: 0.1, target: 'team', label: 'Bailu B1 Max HP' },
    ])
    t.stepUntil('a')
    expect(t.maxHp('a')).toBeCloseTo(11_000, 6)
    t.stepUntil('a')
    expect(t.maxHp('a')).toBe(BASE_HP)
  })

  it('B1: nothing from a heal that does not go over, or without the trace', () => {
    const t = setup()
    t.hurt('a', 9000)
    t.hurt('b', 9000)
    t.hurt('bai', 9000)
    t.use('skill', 'a')
    expect(t.maxHp('a')).toBe(BASE_HP)
    const table = loadLevelTable('1211', 0)!
    const max = maxLevels(table, 0)
    const noB1 = setup({ levels: new LevelView(table, { ...max, majorTraces: [false, true, true] }, 0) })
    noB1.use('skill', 'a')
    expect(noB1.maxHp('a')).toBe(BASE_HP)
  })

  it('keeps a teammate up once per battle, healed for the Talent\'s amount', () => {
    const t = setup()
    t.hurt('a', 50_000)
    expect(t.battle.party.get('a').downed).toBe(false)
    expect(t.hp('a')).toBeCloseTo(REVIVE, 3)
    expect(t.revives()).toBe(0)
    t.hurt('b', 50_000)
    expect(t.battle.party.get('b').downed).toBe(true)
  })

  it('E6: twice', () => {
    const t = setup({ eidolon: 6 })
    t.hurt('a', 50_000)
    t.hurt('a', 50_000)
    expect(t.battle.party.get('a').downed).toBe(false)
    t.hurt('a', 50_000)
    expect(t.battle.party.get('a').downed).toBe(true)
  })

  it('does not revive herself, nor anyone once she is down', () => {
    const t = setup()
    t.hurt('bai', 50_000)
    expect(t.battle.party.get('bai').downed).toBe(true)
    t.hurt('a', 50_000)
    expect(t.battle.party.get('a').downed).toBe(true)
  })

  it('the attack that downs a holder gets no Invigoration heal and spends no trigger', () => {
    const t = setup()
    t.ult()
    t.hurt('a', 50_000)
    const revived = t.hp('a')
    t.hit('a')
    expect(t.hp('a')).toBeCloseTo(revived, 6)
    t.hit('a')
    expect(t.hp('a')).toBeGreaterThan(revived)
    t.hurt('a', 1)
    expect(t.healed.filter((h) => h.unit === 'a' && Math.abs(h.amount + h.overheal - TALENT) < 1e-6)).toHaveLength(1)
  })

  it('E1: 8 fixed energy when Invigoration ends on a full-HP ally, none on a hurt one', () => {
    const t = setup({ eidolon: 1 })
    t.ult()
    t.hurt('b', 5000)
    // Allies also gain Energy from being hit, so only the 8 is looked for.
    const eights: string[] = []
    t.battle.timeline.bus.on('energyGained', (g) => { if (g.amount === 8) eights.push(g.unit) })
    const empty = (who: string) => () => t.battle.party.setEnergy(who, 0)
    t.stepUntil('a', empty('a'))
    t.stepUntil('a', empty('a'))
    t.stepUntil('b', empty('b'))
    t.stepUntil('b', empty('b'))
    expect(t.has('b')).toBe(false)
    expect(eights).toContain('a')
    expect(eights).not.toContain('b')
  })

  it('E2: Outgoing Healing switch for 2 of her turns after the Ultimate', () => {
    const t = setup({ eidolon: 2 })
    t.ult()
    expect(t.bai.instance.attackerState('enemy1').characterConditionals).toMatchObject({ e2UltHealingBuff: true })
    t.stepUntil('bai')
    expect(t.battle.timeline.modifiers.has('bai', E2_BUFF)).toBe(true)
    t.stepUntil('bai')
    expect(t.bai.instance.attackerState('enemy1').characterConditionals).toMatchObject({ e2UltHealingBuff: false })
  })

  it('E4: each Skill heal is a stack of DMG for 2 turns, up to 3', () => {
    const t = setup({ eidolon: 4 })
    const stacks = (who: string) => t.bai.instance.teammateState(t.battle.member(who), 'enemy1').characterConditionals!.e4SkillHealingDmgBuffStacks as number
    t.use('skill', 'a')
    // One sure stack and two thirds-chances.
    expect(stacks('a')).toBeCloseTo(1 + 2 / 3, 9)
    expect(stacks('b')).toBeCloseTo(2 / 3, 9)
    for (let i = 0; i < 2; i++) {
      t.battle.gainSkillPoints(1)
      t.use('skill', 'a')
    }
    expect(stacks('a')).toBeLessThanOrEqual(3)
    expect(stacks('a')).toBeGreaterThan(2.9)
    t.stepUntil('a')
    t.stepUntil('a')
    expect(stacks('a')).toBe(0)
  })

  it('technique: Invigoration on everyone at the start', () => {
    const t = setup({ techniques: true })
    for (const u of ['bai', 'a', 'b']) expect(t.has(u)).toBe(true)
    expect(setup().has('a')).toBe(false)
  })

  it('countdowns: the E2 switch, B1 Max HP and E4 stacks all count at the end of a turn', () => {
    const across = (t: ReturnType<typeof setup>, unit: string, n: number, present: () => boolean) => {
      const seen: boolean[] = []
      for (let i = 0; i < n; i++) t.stepUntil(unit, () => seen.push(present()))
      return seen
    }
    const e2 = setup({ eidolon: 2 })
    e2.ult()
    expect(across(e2, 'bai', 2, () => e2.battle.timeline.modifiers.has('bai', E2_BUFF))).toEqual([true, true])

    const b1 = setup()
    b1.use('skill', 'a')
    expect(across(b1, 'a', 2, () => b1.maxHp('a') > BASE_HP)).toEqual([true, true])

    const e4 = setup({ eidolon: 4 })
    e4.use('skill', 'a')
    const stacked = () => (e4.bai.instance.teammateState(e4.battle.member('a'), 'enemy1').characterConditionals!.e4SkillHealingDmgBuffStacks as number) > 0
    expect(across(e4, 'a', 2, stacked)).toEqual([true, true])
  })
})

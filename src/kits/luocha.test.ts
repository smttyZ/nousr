import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { AUTO_CD, E2_SHIELD, E4_WEAKEN, E6_RES, Luocha, luochaScalings, ZONE } from './luocha'

const profile = { ...loadEnemyProfile('generic-moc'), atk: 0 }
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ATK = 2000
/** The kernel's heal amounts at the maximum level: 60% ATK + 800 and 18% ATK + 240. */
const SKILL = 2000
const TALENT = 600
const B2 = 0.07 * ATK + 93

function recording() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      const heal = (amount: number) => [{ damage: amount, output: 'HEAL' as const }]
      return fakeResult({ BASIC: hit, ULT: hit, BREAK: hit, SKILL_HEAL: heal(SKILL), TALENT_HEAL: heal(TALENT) }, { ...ZERO_STATS, ATK })
    },
  }
  return { kernel, requests }
}

const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (kind: 'basic' | 'trigger', shape: 'single' | 'aoe') => () =>
      battle.performAction(self.key, kind, kind, () => {
        battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape, scaling: 1, hit: 0 }] })
      })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic', 'single') },
        sweep: { kind: 'basic', canUse: () => true, use: act('basic', 'aoe') },
        trigger: { kind: 'basic', canUse: () => true, use: act('trigger', 'aoe') },
        idle: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'idle', 'basic', () => {}) },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, kit: Kit, eidolon: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd: 1 },
  kernel: { unit: { characterId: kit.characterId === 'ally' ? key : kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

function setup(options: { eidolon?: number, enemyCount?: number, techniques?: boolean, levels?: LevelView } = {}) {
  const { kernel, requests } = recording()
  const battle = new Battle({
    members: [member('luo', Luocha, options.eidolon ?? 0, options.levels), member('a', ally, 0), member('b', ally, 0)],
    policy: [{ unit: 'luo', use: 'basic', when: [] }, { unit: 'a', use: 'idle', when: [] }, { unit: 'b', use: 'idle', when: [] }],
    profile,
    enemyCount: options.enemyCount ?? 1,
    weaknesses: 'all',
    cycles: 20,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const actions: EngineEvents['actionUsed'][] = []
  const healed: EngineEvents['healed'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  battle.timeline.bus.on('healed', (h) => healed.push(h))
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const luo = battle.member('luo')
  if (options.techniques !== undefined) luo.instance.onBattleStart!({ techniques: options.techniques })
  const use = (action: 'basic' | 'skill' | 'ultimate', target?: string) => luo.instance.actions[action]!.use(target)
  const ult = () => {
    battle.party.setEnergy('luo', 100)
    use('ultimate')
  }
  const act = (who: string, action = 'basic') => battle.member(who).instance.actions[action]!.use()
  const read = (name: string) => luo.instance.quantities![name]!()
  const hp = (who: string) => battle.party.get(who).hp
  const hurt = (who: string, amount: number) => battle.party.takeDamage(who, amount, 'enemy1')
  const zone = () => battle.timeline.modifiers.has('luo', ZONE)
  const autos = () => actions.filter((a) => a.action === 'auto_skill')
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
  return { battle, requests, actions, healed, dealt, luo, use, ult, act, read, hp, hurt, zone, autos, stepUntil }
}

describe('Luocha', () => {
  it('has the multiples of the text, and scales the Ultimate with its level', () => {
    expect(luochaScalings(0)).toEqual({ basic: 1, ult: 2 })
    expect(luochaScalings(3)).toEqual({ basic: 1.1, ult: 2 })
    expect(luochaScalings(5)).toEqual({ basic: 1.1, ult: 2.16 })
    const table = loadLevelTable('1203', 0)!
    const max = maxLevels(table, 0)
    const low = new LevelView(table, { ...max, abilities: { ...max.abilities, ult: 6, skill: 6, talent: 6 } }, 0)
    const t = setup({ levels: low })
    t.ult()
    expect(t.dealt[0]!.damage / 1000).toBeCloseTo(1.6, 9)
    // Skill at level 6: 52% + 620 against the maximum's 60% + 800 the kernel prices.
    t.hurt('a', 4000)
    t.use('skill', 'a')
    expect(t.hp('a')).toBeCloseTo(6000 + SKILL * (0.52 * ATK + 620) / (0.6 * ATK + 800), 6)
  })

  it('Basic ATK: +1 Skill Point, +20 energy; Skill: -1, +30, a heal and an Abyss Flower; it needs a target', () => {
    const t = setup()
    t.use('basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get('luo').energy).toBeCloseTo(20, 9)
    t.hurt('a', 4000)
    t.use('skill', 'a')
    expect(t.battle.skillPoints).toBe(3)
    expect(t.battle.party.get('luo').energy).toBeCloseTo(50, 9)
    expect(t.hp('a')).toBeCloseTo(8000, 6)
    expect(t.read('flowers')).toBe(1)
    expect(() => t.use('skill')).toThrow(/target/)
  })

  it('Ultimate: 100 energy, then 5, and an Abyss Flower', () => {
    const t = setup({ enemyCount: 3 })
    t.ult()
    expect(t.battle.party.get('luo').energy).toBeCloseTo(5, 9)
    expect(t.read('flowers')).toBe(1)
    expect(t.dealt.filter((d) => d.attacker === 'luo')).toHaveLength(3)
  })

  it('the second stack opens the Zone after the ability; no stacks while it is up', () => {
    const t = setup()
    t.use('skill', 'a')
    expect(t.zone()).toBe(false)
    t.hurt('luo', 1000)
    t.ult()
    expect(t.zone()).toBe(true)
    expect(t.read('flowers')).toBe(0)
    // The Ultimate that opened it healed nobody through the Zone.
    expect(t.healed.some((h) => h.unit === 'luo' && h.amount > 0)).toBe(false)
    t.use('skill', 'a')
    expect(t.read('flowers')).toBe(0)
  })

  it('the Zone lasts 2 of his turns, the one it opened in not counted', () => {
    const t = setup()
    t.stepUntil('luo', () => {
      t.use('skill', 'a')
      t.use('skill', 'a')
    })
    expect(t.zone()).toBe(true)
    t.stepUntil('luo')
    expect(t.zone()).toBe(true)
    let during = false
    t.stepUntil('luo', () => {
      during = t.zone()
    })
    expect(during).toBe(true)
    expect(t.zone()).toBe(false)
  })

  it('in the Zone an attack heals the attacker once, and B2 the others; a trigger heals nobody', () => {
    const t = setup({ enemyCount: 3, techniques: true })
    for (const u of ['luo', 'a', 'b']) t.hurt(u, 4000)
    t.act('a', 'trigger')
    expect(t.hp('a')).toBe(6000)
    t.act('a', 'sweep')
    expect(t.hp('a')).toBeCloseTo(6000 + TALENT, 6)
    expect(t.hp('b')).toBeCloseTo(6000 + B2, 6)
    expect(t.hp('luo')).toBeCloseTo(6000 + B2, 6)
  })

  it('outside the Zone an attack heals nobody', () => {
    const t = setup({ techniques: false })
    t.hurt('a', 1000)
    t.act('a')
    expect(t.hp('a')).toBe(9000)
  })

  it('triggers his Skill on the lowest ally at 50% or less, free, once the action is over', () => {
    const t = setup()
    t.hurt('a', 6000)
    t.hurt('b', 7000)
    expect(t.autos()).toHaveLength(0)
    t.act('a', 'idle')
    expect(t.autos()).toHaveLength(1)
    expect(t.autos()[0]!.kind).toBe('trigger')
    expect(t.hp('b')).toBeCloseTo(3000 + SKILL, 6)
    expect(t.hp('a')).toBe(4000)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.battle.party.get('luo').energy).toBeCloseTo(30, 9)
    expect(t.read('flowers')).toBe(1)
    expect(t.read('auto_skill_ready')).toBe(false)
  })

  it('does not trigger above 50%', () => {
    const t = setup()
    t.hurt('a', 4900)
    t.act('a', 'idle')
    expect(t.autos()).toHaveLength(0)
  })

  it('cools down for 2 of his turns; a drop meanwhile is forgotten and he waits for another', () => {
    const t = setup()
    t.hurt('a', 6000)
    t.act('a', 'idle')
    t.hurt('b', 8000)
    t.act('a', 'idle')
    expect(t.autos()).toHaveLength(1)
    t.stepUntil('luo')
    expect(t.battle.timeline.modifiers.has('luo', AUTO_CD)).toBe(true)
    t.stepUntil('luo')
    expect(t.battle.timeline.modifiers.has('luo', AUTO_CD)).toBe(false)
    // b is still at 20%, but nobody has lost HP since the cooldown ended (script: asked only when HP drops).
    expect(t.autos()).toHaveLength(1)
    t.hurt('luo', 10)
    t.act('a', 'idle')
    expect(t.autos()).toHaveLength(2)
  })

  it('the cooldown is asked when HP drops, not when the Skill would be used', () => {
    const t = setup()
    t.hurt('a', 6000)
    t.act('a', 'idle')
    t.hurt('b', 8000)
    t.battle.timeline.modifiers.remove('luo', AUTO_CD)
    t.act('a', 'idle')
    expect(t.autos()).toHaveLength(1)
  })

  it('a drop on an enemy turn is answered at the end of that turn', () => {
    const t = setup()
    t.stepUntil('enemy1', () => t.hurt('a', 6000))
    expect(t.autos()).toHaveLength(1)
  })

  it('a triggered Skill that gives the second stack opens the Zone', () => {
    const t = setup()
    t.use('skill', 'a')
    t.hurt('a', 6000)
    t.act('b', 'idle')
    expect(t.zone()).toBe(true)
  })

  it('being downed closes the Zone', () => {
    const t = setup({ techniques: true })
    t.hurt('luo', 20_000)
    expect(t.zone()).toBe(false)
  })

  it('technique: the Zone is open at the start; without it, not', () => {
    expect(setup({ techniques: true }).zone()).toBe(true)
    expect(setup({ techniques: false }).zone()).toBe(false)
  })

  it('tells Fribbels whether the Zone is up', () => {
    const on = setup({ techniques: true })
    expect(on.luo.instance.attackerState('enemy1').characterConditionals).toMatchObject({ fieldActive: true, e6ResReduction: false })
    expect(on.luo.instance.teammateState(on.battle.member('a'), 'enemy1').characterConditionals).toMatchObject({ fieldActive: true })
    expect(setup().luo.instance.attackerState('enemy1').characterConditionals).toMatchObject({ fieldActive: false })
  })

  it('E2: under 50% the heal gets +30% Outgoing Healing, else a Shield for 2 of the ally\'s turns', () => {
    const t = setup({ eidolon: 2 })
    t.hurt('a', 6000)
    t.use('skill', 'a')
    expect(t.hp('a')).toBeCloseTo(4000 + SKILL * 1.3, 6)
    expect(t.battle.party.shield('a')).toBe(0)
    t.use('skill', 'b')
    expect(t.battle.party.shield('b')).toBeCloseTo(0.18 * ATK + 240, 6)
    t.stepUntil('b')
    expect(t.battle.timeline.modifiers.has('b', E2_SHIELD)).toBe(true)
    t.stepUntil('b')
    expect(t.battle.party.shield('b')).toBe(0)
  })

  it('E2: an ally hurt but at 50% or more gets the Shield, not the boost', () => {
    const t = setup({ eidolon: 2 })
    t.hurt('a', 3000)
    t.use('skill', 'a')
    expect(t.hp('a')).toBeCloseTo(7000 + SKILL, 6)
    expect(t.battle.party.shield('a')).toBeGreaterThan(0)
  })

  it('E4: enemies are Weakened and allies take 12% less while the Zone is up', () => {
    const t = setup({ eidolon: 4, enemyCount: 3, techniques: true })
    for (const e of ['enemy1', 'enemy2', 'enemy3']) expect(t.battle.timeline.modifiers.has(e, E4_WEAKEN)).toBe(true)
    for (const u of ['luo', 'a', 'b']) expect(t.battle.party.damageTakenMultiplier(u)).toBeCloseTo(0.88, 9)
    t.stepUntil('luo')
    t.stepUntil('luo')
    expect(t.zone()).toBe(false)
    expect(t.battle.timeline.modifiers.has('enemy1', E4_WEAKEN)).toBe(false)
    expect(t.battle.party.damageTakenMultiplier('a')).toBe(1)
  })

  it('E6: the Ultimate lowers RES for 2 enemy turns, before its own damage', () => {
    const t = setup({ eidolon: 6 })
    t.ult()
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({ e6ResReduction: true })
    t.stepUntil('enemy1')
    expect(t.battle.timeline.modifiers.has('enemy1', E6_RES)).toBe(true)
    t.stepUntil('enemy1')
    expect(t.battle.timeline.modifiers.has('enemy1', E6_RES)).toBe(false)
  })

  it('countdowns: the Shield and the RES drop at turn end, the cooldown at turn start', () => {
    const across = (t: ReturnType<typeof setup>, unit: string, n: number, present: () => boolean) => {
      const seen: boolean[] = []
      for (let i = 0; i < n; i++) t.stepUntil(unit, () => seen.push(present()))
      return seen
    }
    const shield = setup({ eidolon: 2 })
    shield.use('skill', 'b')
    expect(across(shield, 'b', 2, () => shield.battle.party.shield('b') > 0)).toEqual([true, true])

    const res = setup({ eidolon: 6 })
    res.ult()
    expect(across(res, 'enemy1', 2, () => res.battle.timeline.modifiers.has('enemy1', E6_RES))).toEqual([true, true])

    const cooldown = setup()
    cooldown.hurt('a', 6000)
    cooldown.act('a', 'idle')
    expect(across(cooldown, 'luo', 2, () => cooldown.battle.timeline.modifiers.has('luo', AUTO_CD))).toEqual([true, false])
  })
})

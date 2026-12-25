import { describe, expect, it } from 'vitest'
import { onSummonTurn } from '../battle/testing'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitShape, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { Ashveil, ashveilScalings, BAIT, BAIT_DEF_DOWN, E4_ATK, E6_RES_DOWN } from './ashveil'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% of the scaling stat for every hit, whatever the state. */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 0 }] })
    },
  }
}

type AllyMove = { kind: EngineEvents['actionUsed']['kind'], shape?: HitShape & { hit?: number } }
/** A teammate whose actions are set by the test: `battle.member('ally').instance.actions.<name>.use()`. */
function allyKit(moves: Record<string, AllyMove>): Kit {
  return {
    characterId: '1308',
    path: 'Nihility',
    element: 'Lightning',
    maxEnergy: 0,
    create: (battle, self) => ({
      actions: Object.fromEntries(
        Object.entries(moves).map(([name, move]) => [name, {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(self.key, name, move.kind, () => {
              if (move.shape) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ hit: 0, ...move.shape }] })
            }),
        }]),
      ),
      attackerState: () => ({}),
      teammateState: () => ({}),
    }),
  }
}

const MOVES: Record<string, AllyMove> = {
  basic: { kind: 'basic', shape: { shape: 'single', scaling: 1 } },
  aoe: { kind: 'skill', shape: { shape: 'aoe', scaling: 1 } },
  bounce: { kind: 'skill', shape: { shape: 'bounce', scaling: 1, hits: 1 } },
  buff: { kind: 'skill' },
  zone: { kind: 'trigger', shape: { shape: 'aoe', scaling: 1 } },
}

const levelView = (eidolon: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1504', 0)!
  const levels = maxLevels(table, eidolon)
  change(levels)
  return new LevelView(table, levels, eidolon)
}

interface Options {
  eidolon?: number
  enemyCount?: number
  levels?: LevelView
  techniques?: boolean
  skillPoints?: number
  moves?: Record<string, AllyMove>
  energyRegen?: number
  overrides?: Partial<BattleSetup>
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const requests: DamageRequest[] = []
  const av: MemberSetup = {
    key: 'av',
    kit: Ashveil,
    eidolon,
    affinitiveEidolon: false,
    ...(options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100, energyRegen: options.energyRegen ?? 0 },
    kernel: { unit: { characterId: '1504', lightConeId: '23056', eidolon, superimposition: 1 }, build: noBuild },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit(options.moves ?? MOVES),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [av, ally],
    policy: [{ unit: 'av', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemyCount ?? 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: options.skillPoints ?? 3, techniques: false },
    kernel: makeKernel(requests),
    ...options.overrides,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: options.techniques ?? false })

  const actions: EngineEvents['actionUsed'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  const attacks: EngineEvents['attackResolved'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))

  const av_ = battle.member('av').instance
  const read = (name: string) => av_.quantities![name]!() as number
  const use = (name: string, target?: string) => av_.actions[name]!.use(target)
  const act = (name: string) => battle.member('ally').instance.actions[name]!.use()
  const ult = (target?: string) => {
    battle.party.setEnergy('av', 150)
    use('ultimate', target)
  }
  const energy = () => battle.party.get('av').energy
  const [left, mid, right] = battle.enemies.ids as [string, string, string]
  const hasBait = (enemy: string) => battle.timeline.modifiers.has(enemy, `${BAIT}:av`)
  /** The kernel request for one of her attacks against the primary, after pricing it now. */
  const state = (enemy = battle.primary) => av_.attackerState(enemy)
  return { battle, requests, actions, dealt, attacks, read, use, act, ult, energy, left, mid, right, hasBait, state, instance: av_ }
}

/** Damage of an action, by its name: the sum over the actions of that name. */
const damageOf = (actions: EngineEvents['actionUsed'][], name: string) => actions.filter((a) => a.action === name).reduce((n, a) => n + a.damage, 0)

describe('Ashveil: the kit declaration', () => {
  it('is Hunt, Lightning, 150 energy, original version only', () => {
    expect([Ashveil.path, Ashveil.element, Ashveil.maxEnergy, Ashveil.abilityVersions]).toEqual(['Hunt', 'Lightning', 150, [0]])
  })

  it('takes its multiples by eidolon (E3: basic and ult; E5: skill and talent)', () => {
    expect(ashveilScalings(0)).toEqual({ basic: 1, skill: 2, skillBait: 1, defDown: 0.4, ult: 4, bite: 2, talent: 2 })
    expect(ashveilScalings(2)).toEqual(ashveilScalings(0))
    expect(ashveilScalings(3)).toEqual({ basic: 1.1, skill: 2, skillBait: 1, defDown: 0.4, ult: 4.4, bite: 2.2, talent: 2 })
    expect(ashveilScalings(5)).toEqual({ basic: 1.1, skill: 2.2, skillBait: 1.1, defDown: 0.44, ult: 4.4, bite: 2.2, talent: 2.2 })
  })
})

describe('Ashveil: summons', () => {
  it("an untargetable summon's attack on the Bait gives no Follow-Up and no energy, its owner's does", () => {
    const t = setup()
    const follow = () => t.actions.filter((x) => x.actor === 'av' && x.kind === 'followUp').length
    let summon: number[] = []
    let energy = 0
    onSummonTurn(t.battle, 'ally', () => {
      const before = [follow(), t.energy()] as const
      t.act('basic')
      summon = [follow() - before[0], t.energy() - before[1]]
      energy = t.energy()
    })
    expect(summon).toEqual([0, 0])
    t.act('basic')
    expect(follow()).toBe(1)
    expect(t.energy()).toBeGreaterThan(energy)
  })
})

describe('Ashveil: Basic ATK and Skill', () => {
  it('Basic ATK: 100%, +20 energy, +1 SP, 30 toughness', () => {
    const t = setup({ skillPoints: 2 })
    const before = t.battle.enemies.toughness(t.mid)
    t.use('basic')
    expect(damageOf(t.actions, 'basic')).toBeCloseTo(1000, 9)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(3)
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(30, 9)
  })

  it('the Bait starts on the primary target and every enemy has the DEF debuff', () => {
    const t = setup()
    expect([t.hasBait(t.left), t.hasBait(t.mid), t.hasBait(t.right)]).toEqual([false, true, false])
    for (const enemy of t.battle.enemies.ids) expect(t.battle.timeline.modifiers.get(enemy, `${BAIT_DEF_DOWN}:av`)?.debuff).toBe(true)
    expect(t.battle.timeline.modifiers.has(t.mid, `${E6_RES_DOWN}:av`)).toBe(false)
  })

  it('Skill on the Bait: 200% + 100% = 3,000, spends 1 SP and recovers 1, +30 energy, 60 toughness', () => {
    const t = setup({ skillPoints: 3 })
    const before = t.battle.enemies.toughness(t.mid)
    t.use('skill')
    expect(damageOf(t.actions, 'skill')).toBeCloseTo(3000, 9)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.energy()).toBe(30)
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(60, 9)
  })

  it('Skill on another enemy moves the Bait there: 200% only, no SP back; the Bait is a debuff of the action', () => {
    const t = setup({ skillPoints: 3 })
    t.use('skill', t.left)
    expect(damageOf(t.actions, 'skill')).toBeCloseTo(2000, 9)
    expect(t.battle.skillPoints).toBe(2)
    expect([t.hasBait(t.left), t.hasBait(t.mid)]).toEqual([true, false])
    expect(t.actions[0]!.debuffed).toEqual([t.left])
    // The second Skill on it has the bonus.
    t.use('skill', t.left)
    expect(damageOf(t.actions, 'skill')).toBeCloseTo(2000 + 3000, 9)
    expect(t.battle.skillPoints).toBe(2)
  })

  it('cannot use the Skill without a Skill Point, and refuses an ally as target', () => {
    const t = setup({ skillPoints: 0 })
    expect(t.instance.actions.skill!.canUse()).toBe(false)
    expect(setup({ skillPoints: 1 }).instance.actions.skill!.canUse()).toBe(true)
    expect(() => t.use('skill', 'ally')).toThrow(/not an enemy/)
  })

  it('E5: Skill 220% + 110% = 3,300; E3: Basic 110%', () => {
    const t = setup({ eidolon: 5 })
    t.use('skill')
    t.use('basic')
    expect(damageOf(t.actions, 'skill')).toBeCloseTo(3300, 9)
    expect(damageOf(t.actions, 'basic')).toBeCloseTo(1100, 9)
  })
})

describe('Ashveil: the Talent', () => {
  it('after an ally attacks the Bait: +8 energy, 1 Charge, a 200% Follow-Up (+5 energy, 15 toughness, +2 Gluttony)', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.mid)
    expect(t.read('charge')).toBe(2)
    t.act('basic')
    expect(t.read('charge')).toBe(1)
    expect(t.read('gluttony')).toBe(2)
    expect(t.energy()).toBeCloseTo(13, 9)
    expect(t.actions.map((a) => [a.actor, a.action, a.kind])).toEqual([['ally', 'basic', 'basic'], ['av', 'talent_follow_up', 'followUp']])
    expect(damageOf(t.actions, 'talent_follow_up')).toBeCloseTo(2000, 9)
    // 30 from nothing of hers (the ally's part has none) and 15 from the Follow-Up.
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(15, 9)
  })

  it('is 10 hits of 20% each, so hit counters see 10', () => {
    const t = setup()
    t.act('basic')
    const fua = t.attacks.find((a) => a.attacker === 'av')!
    expect(fua.ability).toBe('FUA')
    expect(fua.parts).toHaveLength(10)
    for (const part of fua.parts) expect(part.scaling).toBeCloseTo(0.2, 12)
  })

  it('the 8 energy is flat and the 5 is scaled by Energy Regeneration Rate', () => {
    const t = setup({ energyRegen: 1 })
    t.act('basic')
    expect(t.energy()).toBeCloseTo(8 + 10, 9)
  })

  it('with no Charge: the 8 energy still comes, no Follow-Up', () => {
    const t = setup()
    t.act('basic')
    t.act('basic')
    expect(t.read('charge')).toBe(0)
    const energy = t.energy()
    t.act('basic')
    expect(t.energy() - energy).toBeCloseTo(8, 9)
    expect(t.actions.filter((a) => a.action === 'talent_follow_up')).toHaveLength(2)
    expect(t.read('gluttony')).toBe(4)
  })

  it('does not react to an ally that misses the Bait, to a support action, to a trigger, or to herself', () => {
    const t = setup({ moves: { basic: MOVES.basic!, miss: { kind: 'basic', shape: { shape: 'single', scaling: 1, target: 'enemy1' } }, buff: MOVES.buff!, zone: MOVES.zone! } })
    expect(t.left).toBe('enemy1')
    t.act('miss')
    t.act('buff')
    t.act('zone')
    t.use('basic')
    t.use('skill')
    expect(t.read('charge')).toBe(2)
    expect(t.actions.filter((a) => a.action === 'talent_follow_up')).toHaveLength(0)
  })

  it('a random hit that may miss the Bait sets off that share: 1 bounce on 3 enemies is a third', () => {
    const t = setup()
    t.act('bounce')
    expect(t.read('charge')).toBeCloseTo(2 - 1 / 3, 9)
    expect(t.read('gluttony')).toBeCloseTo(2 / 3, 9)
    expect(damageOf(t.actions, 'talent_follow_up')).toBeCloseTo(2000 / 3, 9)
    expect(t.energy()).toBeCloseTo((8 + 5) / 3, 9)
  })

  it('a share larger than the Charge left is cut to it', () => {
    const t = setup()
    t.act('basic')
    t.act('bounce')
    t.act('basic')
    // 2 - 1 - 1/3 = 2/3 left, and the last basic takes all of it.
    expect(t.read('charge')).toBeCloseTo(0, 9)
    expect(t.actions.filter((a) => a.action === 'talent_follow_up').at(-1)!.damage).toBeCloseTo((2000 * 2) / 3, 9)
  })

  it('stops while she is downed, and the Bait and its debuffs leave with her', () => {
    const t = setup()
    t.battle.party.takeDamage('av', 1e9, t.mid)
    expect(t.battle.party.get('av').downed).toBe(true)
    expect(t.hasBait(t.mid)).toBe(false)
    expect(t.battle.timeline.modifiers.has(t.mid, `${BAIT_DEF_DOWN}:av`)).toBe(false)
    t.act('basic')
    expect(t.read('charge')).toBe(2)
  })

  it('technique: +1 Charge (to the maximum of 3)', () => {
    expect(setup({ techniques: true }).read('charge')).toBe(3)
    expect(setup().read('charge')).toBe(2)
  })
})

describe('Ashveil: Gluttony and the Ultimate', () => {
  it('Skill gives 1 Gluttony and the Ultimate 2, before their damage', () => {
    const t = setup()
    t.use('skill')
    expect(t.read('gluttony')).toBe(1)
    expect(t.read('gluttony_gained')).toBe(1)
  })

  it('Ultimate: 400% on the target (Bait moves), 90 toughness, +3 Charge (max 3), +5 energy, then the enhanced Follow-Up', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.left)
    t.ult(t.left)
    expect(t.hasBait(t.left)).toBe(true)
    expect(t.actions.map((a) => a.action)).toEqual(['ultimate', 'enhanced_follow_up'])
    expect(damageOf(t.actions, 'ultimate')).toBeCloseTo(4000, 9)
    // 2 Gluttony: below 4, so only the Talent hit of 200%.
    expect(damageOf(t.actions, 'enhanced_follow_up')).toBeCloseTo(2000, 9)
    expect(t.read('charge')).toBe(3)
    expect(t.read('gluttony')).toBe(4)
    expect(t.energy()).toBeCloseTo(10, 9)
    expect(before - t.battle.enemies.toughness(t.left)).toBeCloseTo(90 + 15, 9)
  })

  it('gives the full 3 Charge from empty', () => {
    const t = setup()
    t.act('basic')
    t.act('basic')
    expect(t.read('charge')).toBe(0)
    t.ult()
    expect(t.read('charge')).toBe(3)
  })

  it('consumes 4 Gluttony per extra 200% instance until below 4, priced at what is left after each', () => {
    const t = setup()
    for (let i = 0; i < 6; i++) t.use('skill')
    // 6 from the Skills, 2 from the Ultimate: 8. The Talent hit sees 8, the bites 4 and 0.
    t.battle.gainSkillPoints(5)
    t.ult()
    expect(damageOf(t.actions, 'enhanced_follow_up')).toBeCloseTo(2000 + 2000 + 2000, 9)
    const priced = t.requests.filter((r) => r.attacker.characterId === '1504').map((r) => r.attacker.characterConditionals!.gluttonyStacks)
    expect(priced).toEqual(expect.arrayContaining([8, 4, 0]))
    expect(t.read('gluttony')).toBe(2)
  })

  it('the bites take no toughness and are 10 hits each', () => {
    const t = setup()
    for (let i = 0; i < 2; i++) t.use('skill')
    const before = t.battle.enemies.toughness(t.mid)
    t.ult()
    // 2 + 2 = 4 Gluttony: one bite.
    expect(t.attacks.filter((a) => a.ability === 'FUA')).toHaveLength(2)
    expect(t.attacks.at(-1)!.parts).toHaveLength(10)
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(90 + 15, 9)
  })

  it('does not consume Charge and gives no flat 8 energy', () => {
    const t = setup()
    t.ult()
    expect(t.read('charge')).toBe(3)
    expect(t.energy()).toBeCloseTo(5 + 5, 9)
  })

  it('comes before other allies answer the Ultimate', () => {
    const t = setup()
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'av' && a.kind === 'ultimate') t.act('buff')
    })
    t.ult()
    expect(t.actions.map((a) => a.action)).toEqual(['ultimate', 'enhanced_follow_up', 'buff'])
  })

  it('Gluttony stops at 12', () => {
    const t = setup()
    for (let i = 0; i < 14; i++) {
      t.battle.gainSkillPoints(1)
      t.use('skill')
    }
    expect(t.read('gluttony')).toBe(12)
  })

  it('canUse follows the 150 energy', () => {
    const t = setup()
    t.battle.party.setEnergy('av', 149)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('av', 150)
    expect(t.instance.actions.ultimate!.canUse()).toBe(true)
  })

  it('E3: Ultimate 440% and 220% bites', () => {
    const t = setup({ eidolon: 3 })
    for (let i = 0; i < 2; i++) t.use('skill')
    t.ult()
    expect(damageOf(t.actions, 'ultimate')).toBeCloseTo(4400, 9)
    expect(damageOf(t.actions, 'enhanced_follow_up')).toBeCloseTo(2000 + 2200, 9)
  })
})

describe('Ashveil: eidolons', () => {
  const enemyState = (t: ReturnType<typeof setup>, enemy: string) => t.state(enemy).characterConditionals!

  it('E1: off at E0; at E1 +24%, and +36% for an enemy at 50% HP or less', () => {
    expect(enemyState(setup(), 'enemy2')).toMatchObject({ e1DmgVulnerability: false, e1TargetHpBelow50: false })
    const t = setup({ eidolon: 1 })
    expect(enemyState(t, t.mid)).toMatchObject({ e1DmgVulnerability: true, e1TargetHpBelow50: false })
    const { max } = t.battle.enemyHp(t.mid)
    t.battle.dealFlatDamage({ attacker: 'ally', enemy: t.mid, amount: max / 2 - 1, kind: 'FLAT', label: 'x' })
    expect(enemyState(t, t.mid).e1TargetHpBelow50).toBe(false)
    t.battle.dealFlatDamage({ attacker: 'ally', enemy: t.mid, amount: 1, kind: 'FLAT', label: 'x' })
    expect(enemyState(t, t.mid).e1TargetHpBelow50).toBe(true)
    expect(enemyState(t, t.left).e1TargetHpBelow50).toBe(false)
    // The same for a teammate's attack.
    const given = t.instance.teammateState(t.battle.member('ally'), t.mid).characterConditionals!
    expect(given).toEqual({ baitActive: true, e1DmgVulnerability: true, e1TargetHpBelow50: true })
  })

  it('E2: Gluttony to 18, and 35% of the consumed comes back (rounded down), after the +2', () => {
    const t = setup({ eidolon: 2 })
    for (let i = 0; i < 20; i++) {
      t.battle.gainSkillPoints(1)
      t.use('skill')
    }
    expect(t.read('gluttony')).toBe(18)
    t.ult()
    // 18 -> four bites (16 consumed) leave 2; +2 = 4; floor(16 x 0.35) = 5 -> 9.
    expect(t.attacks.filter((a) => a.ability === 'FUA')).toHaveLength(5)
    expect(t.read('gluttony')).toBe(9)
  })

  it('E4: ATK up from the Ultimate (included) for 3 of her turns, counted at turn end', () => {
    const t = setup({ eidolon: 4 })
    expect(enemyState(t, t.mid).e4AtkBuff).toBe(false)
    t.ult()
    expect(t.requests.filter((r) => r.attacker.characterId === '1504')[0]!.attacker.characterConditionals!.e4AtkBuff).toBe(true)
    const has = () => t.battle.timeline.modifiers.has('av', `${E4_ATK}:av`)
    const turn = (serial: number) => ({ unit: 'av', serial, index: serial, at: 0, cycle: 1 })
    t.battle.timeline.modifiers.tick(turn(1), 'turnStart')
    for (let i = 1; i <= 2; i++) t.battle.timeline.modifiers.tick(turn(i), 'turnEnd')
    expect(has()).toBe(true)
    t.battle.timeline.modifiers.tick(turn(3), 'turnEnd')
    expect(has()).toBe(false)
    expect(t.battle.timeline.modifiers.get('av', `${E4_ATK}:av`)).toBeUndefined()
  })

  it('E4 does nothing below E4', () => {
    const t = setup({ eidolon: 3 })
    t.ult()
    expect(enemyState(t, t.mid).e4AtkBuff).toBe(false)
  })

  it('E6: RES debuff on every enemy; DMG counts the Gluttony gained, overflow included, up to 30', () => {
    const t = setup({ eidolon: 6 })
    for (const enemy of t.battle.enemies.ids) expect(t.battle.timeline.modifiers.has(enemy, `${E6_RES_DOWN}:av`)).toBe(true)
    for (let i = 0; i < 20; i++) {
      t.battle.gainSkillPoints(1)
      t.use('skill')
    }
    expect(t.read('gluttony')).toBe(18)
    expect(t.read('gluttony_gained')).toBe(20)
    expect(enemyState(t, t.mid).e6GluttonyGainedStacks).toBe(20)
    t.ult()
    // +2 (Ultimate), +2 (Follow-Up), +5 (refund).
    expect(t.read('gluttony_gained')).toBe(29)
    t.ult()
    expect(t.read('gluttony_gained')).toBe(30)
    expect(enemyState(setup({ eidolon: 5 }), 'enemy2').e6GluttonyGainedStacks).toBe(0)
  })
})

describe('Ashveil: kernel switches, levels and traces', () => {
  it('tells the kernel the live state for her and for teammates', () => {
    const t = setup()
    expect(t.state().characterConditionals).toEqual({
      baitActive: true, e1DmgVulnerability: false, e1TargetHpBelow50: false, targetBait: true,
      enhancedFua: false, gluttonyStacks: 0, e4AtkBuff: false, e6GluttonyGainedStacks: 0,
    })
    expect(t.state(t.left).characterConditionals!.targetBait).toBe(false)
    expect(t.state().injectedBuffs).toEqual([])
    expect(t.instance.teammateState(t.battle.member('ally'), t.mid).injectedBuffs).toEqual([])
  })

  it('a lower Skill level scales the multiples and takes DEF reduction off', () => {
    const levels = levelView(0, (l) => { l.abilities.skill = 1 })
    const t = setup({ levels })
    t.use('skill')
    // Level 1: 100% + 50%.
    expect(damageOf(t.actions, 'skill')).toBeCloseTo(1500, 9)
    const [buff] = t.state().injectedBuffs!
    expect(buff).toMatchObject({ stat: 'DEF_PEN', target: 'team' })
    expect(buff!.value).toBeCloseTo(-0.2, 12)
  })

  it('lower Basic, Ultimate and Talent levels scale their multiples', () => {
    const levels = levelView(0, (l) => { l.abilities.basic = 1; l.abilities.ult = 1; l.abilities.talent = 1 })
    const t = setup({ levels })
    t.use('basic')
    t.act('basic')
    for (let i = 0; i < 2; i++) t.use('skill')
    t.ult()
    expect(damageOf(t.actions, 'basic')).toBeCloseTo(500 + 1000, 9)
    expect(damageOf(t.actions, 'talent_follow_up')).toBeCloseTo(1000, 9)
    expect(damageOf(t.actions, 'ultimate')).toBeCloseTo(2000, 9)
    // Talent 100% + one bite of 100% (Gluttony 2 + 2 + 2 = 6).
    expect(damageOf(t.actions, 'enhanced_follow_up')).toBeCloseTo(1000 + 1000, 9)
  })

  it('B1 locked: the Skill and Ultimate give no Gluttony', () => {
    const t = setup({ levels: levelView(0, (l) => { l.majorTraces[0] = false }) })
    t.use('skill')
    t.ult()
    expect(t.read('gluttony')).toBe(2)
  })

  it('B2 and B3 locked: Fribbels\' bonuses are cancelled with negative buffs', () => {
    const t = setup({ levels: levelView(0, (l) => { l.majorTraces[1] = false; l.majorTraces[2] = false }) })
    t.act('basic')
    const buffs = t.state().injectedBuffs!
    expect(buffs.map((b) => [b.stat, b.damageType, b.target])).toEqual([['CRIT_DMG', undefined, 'team'], ['CRIT_DMG', 'FUA', 'team'], ['DMG_PERCENT', 'FUA', 'self']])
    expect(buffs.map((b) => b.value)).toEqual([-0.4, -0.8, -1])
  })
})

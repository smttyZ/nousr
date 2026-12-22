import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { ResolutionShinesAsPearlsOfSweat } from '../equipment/resolutionShinesAsPearlsOfSweat'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels, type MemberLevels } from '../levels/levels'
import { Acheron } from './acheron'
import type { Kit } from './kit'
import { Pela, pelaScalings } from './pela'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100%. Pela's hits as Fribbels builds them: hit 1 is E6's, only with `enemyDebuffed`. */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = (scaling: number) => ({ damage: 1000 * scaling, scaling })
      if (request.attacker.characterId !== '1106') {
        return fakeResult({ BASIC: [hit(1)], SKILL: [hit(1)], ULT: [hit(1)], FUA: [hit(1)], BREAK: [{ damage: 100 }] })
      }
      const e = request.attacker.eidolon
      const s = pelaScalings(e)
      const extra = e >= 6 && request.attacker.characterConditionals?.enemyDebuffed === true ? [hit(0.4)] : []
      return fakeResult({ BASIC: [hit(s.basic), ...extra], SKILL: [hit(s.skill), ...extra], ULT: [hit(s.ult), ...extra], BREAK: [{ damage: 100 }] })
    },
  }
}

/** A plain ally: one Basic ATK on the primary that debuffs nothing. */
const Ally: Kit = {
  characterId: 'ally',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () =>
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  energyRegen?: number
  lightCone?: boolean
  others?: MemberSetup[]
  levels?: Partial<Omit<MemberLevels, 'abilities'>> & { abilities?: MemberLevels['abilities'] }
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0, lightConeId = '20000'): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1 },
  kernel: { unit: { characterId, lightConeId, eidolon, superimposition: 5 }, build: noBuild },
})

function setup(options: Options = {}) {
  const { eidolon = 0, energyRegen = 0, lightCone = false, others = [], levels, ...overrides } = options
  const table = loadLevelTable('1106', 0)!
  const pela: MemberSetup = {
    ...member('pela', Pela, '1106', eidolon, '21015'),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 1, energyRegen },
    ...(levels && { levels: new LevelView(table, { ...maxLevels(table, eidolon), ...levels } as MemberLevels, eidolon) }),
    ...(lightCone && { equipment: { lightCone: ResolutionShinesAsPearlsOfSweat, sets: [] } }),
  }
  const members = [pela, ...others]
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))
  const use = (action: string, who = 'pela') => battle.member(who).instance.actions[action]!.use()
  const ult = () => {
    battle.party.setEnergy('pela', 110)
    use('ultimate')
  }
  const energy = () => battle.party.get('pela').energy
  const ids = battle.enemies.ids
  const on = (enemy: string) => battle.timeline.modifiers.on(enemy)
  const has = (enemy: string, name: string) => battle.presence(enemy, `pela.${name}:pela`)
  /** Pela's request as attacker / as a teammate, priced last. */
  const own = () => requests.filter((r) => r.attacker.characterId === '1106').at(-1)!
  const mate = () => requests.filter((r) => r.teammates.some((t) => t.characterId === '1106')).at(-1)!
  const mateState = () => mate().teammates.find((t) => t.characterId === '1106')!.characterConditionals!
  const scalings = () => dealt.map((d) => [d.ability, Number(d.scaling.toFixed(6))])
  const start = (techniques: boolean) => battle.member('pela').instance.onBattleStart?.({ techniques })
  return { battle, requests, dealt, actions, use, ult, energy, ids, on, has, own, mate, mateState, scalings, start }
}

const acheron = () => member('acheron', Acheron, '1308')
const ally = () => member('ally', Ally, 'ally')
const debuffIt = (battle: Battle, enemy = battle.primary) => battle.applyDebuff({ id: 'other', target: enemy, source: 'pela' })

describe('Pela: numbers from the in-game text', () => {
  it('by eidolon: E3 raises Skill and Basic ATK, E5 Ultimate and Talent', () => {
    expect(pelaScalings(0)).toEqual({ basic: 1, skill: 2.1, ult: 1, ultDefShred: 0.4, talentEnergy: 10 })
    expect(pelaScalings(2)).toEqual(pelaScalings(0))
    expect(pelaScalings(3)).toEqual({ basic: 1.1, skill: 2.31, ult: 1, ultDefShred: 0.4, talentEnergy: 10 })
    expect(pelaScalings(5)).toEqual({ basic: 1.1, skill: 2.31, ult: 1.08, ultDefShred: 0.42, talentEnergy: 11 })
  })

  it('is a Nihility Ice character with 110 energy, original kit only', () => {
    expect(Pela).toMatchObject({ characterId: '1106', path: 'Nihility', element: 'Ice', maxEnergy: 110, abilityVersions: [0] })
  })
})

describe('Pela: resources and damage', () => {
  it('Basic ATK: +1 SP, +20 energy. Skill: -1 SP, +30 energy. No Talent energy on a clean enemy', () => {
    const t = setup()
    t.use('basic')
    expect([t.battle.skillPoints, t.energy()]).toEqual([4, 20])
    t.use('skill')
    expect([t.battle.skillPoints, t.energy()]).toEqual([3, 50])
    expect(t.scalings()).toEqual([['BASIC', 1], ['SKILL', 2.1]])
  })

  it('needs a Skill Point for the Skill and 110 energy for the Ultimate', () => {
    const t = setup({ start: { energy: 0, skillPoints: 0, techniques: false } })
    const a = t.battle.member('pela').instance.actions
    expect(a.skill!.canUse()).toBe(false)
    t.battle.party.setEnergy('pela', 109)
    expect(a.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('pela', 110)
    expect(a.ultimate!.canUse()).toBe(true)
  })

  it('Ultimate: costs 110, +5, then +10 from the Talent (Exposed is on), every enemy hit and Exposed for 2 turns', () => {
    const t = setup({ enemyCount: 3 })
    t.ult()
    expect(t.energy()).toBe(15)
    expect(t.scalings()).toEqual([['ULT', 1], ['ULT', 1], ['ULT', 1]])
    for (const enemy of t.ids) {
      expect(t.on(enemy)).toEqual([expect.objectContaining({ id: 'pela.exposed:pela', debuff: true, turnsLeft: 2 })])
      expect(t.on(enemy)[0]!.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: enemy })
    }
  })

  it('the Talent is once per attack, whatever the number of debuffed enemies, 11 at E5', () => {
    const t = setup({ eidolon: 5, enemyCount: 5 })
    t.ult()
    expect(t.energy()).toBe(16)
  })

  it('the Talent counts anyone\'s debuff, at the chance it is there, and is scaled by Energy Regeneration Rate', () => {
    const t = setup({ energyRegen: 0.5 })
    t.battle.applyDebuff({ id: 'other', target: t.battle.primary, source: 'pela', chance: 0.4 })
    t.use('basic')
    expect(t.energy()).toBeCloseTo((20 + 10 * 0.4) * 1.5, 12)
  })
})

describe('Pela: what the kernel is told', () => {
  it('Bash reads the enemy before the hit: off on a clean one, on once it is debuffed', () => {
    const t = setup()
    t.use('basic')
    expect(t.own().attacker.characterConditionals).toMatchObject({ enemyDebuffed: false, ultDefPenDebuff: false, e4SkillResShred: false, skillRemovedBuff: false })
    debuffIt(t.battle)
    t.use('basic')
    expect(t.own().attacker.characterConditionals).toMatchObject({ enemyDebuffed: true, skillRemovedBuff: false })
  })

  it('Exposed is on for the Ultimate\'s own hit, and for a teammate afterwards', () => {
    const t = setup({ others: [ally()] })
    t.ult()
    expect(t.own().attacker.characterConditionals).toMatchObject({ enemyDebuffed: true, ultDefPenDebuff: true })
    t.use('basic', 'ally')
    expect(t.mateState()).toEqual({ teamEhrBuff: true, ultDefPenDebuff: true, e4SkillResShred: false })
  })

  it('a teammate with nothing on the enemy gets the switches off, and Secret Strategy still on', () => {
    const t = setup({ others: [ally()] })
    t.use('basic', 'ally')
    expect(t.mateState()).toEqual({ teamEhrBuff: true, ultDefPenDebuff: false, e4SkillResShred: false })
  })

  it('Secret Strategy ends when Pela is downed, and with the trace locked', () => {
    const t = setup({ others: [ally()] })
    t.battle.party.takeDamage('pela', 1e9, t.battle.primary)
    t.use('basic', 'ally')
    expect(t.mateState().teamEhrBuff).toBe(false)
    const locked = setup({ others: [ally()], levels: { majorTraces: [true, false, true] } })
    locked.use('basic', 'ally')
    expect(locked.mateState().teamEhrBuff).toBe(false)
  })

  it('E4: the Skill puts -12% Ice RES on the target first (2 turns), so its own hit has it; below E4 nothing', () => {
    const t = setup({ eidolon: 4, others: [ally()] })
    t.use('skill')
    expect(t.own().attacker.characterConditionals).toMatchObject({ e4SkillResShred: true, enemyDebuffed: true })
    expect(t.on(t.battle.primary)).toEqual([expect.objectContaining({ id: 'pela.e4_ice_res:pela', turnsLeft: 2 })])
    expect(t.energy()).toBe(40)
    t.use('basic', 'ally')
    expect(t.mateState().e4SkillResShred).toBe(true)
    const e3 = setup({ eidolon: 3 })
    e3.use('skill')
    expect(e3.on(e3.battle.primary)).toEqual([])
  })

  it('Exposed wears off after 2 enemy turns', () => {
    const t = setup({ cycles: 2 })
    t.ult()
    const turns: number[] = []
    t.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === t.battle.primary) turns.push(t.has(t.battle.primary, 'exposed'))
    })
    t.battle.run()
    // On for its first two turns, gone by the third.
    expect(turns.slice(0, 3)).toEqual([1, 1, 0])
  })
})

describe('Pela: E6', () => {
  it('Additional DMG 40% on a debuffed target after the attack; none on a clean one, none below E6', () => {
    const clean = setup({ eidolon: 6 })
    clean.use('basic')
    expect(clean.scalings()).toEqual([['BASIC', 1.1]])
    debuffIt(clean.battle)
    clean.use('basic')
    expect(clean.scalings().slice(1)).toEqual([['BASIC', 1.1], ['BASIC', 0.4]])

    const e5 = setup({ eidolon: 5 })
    debuffIt(e5.battle)
    e5.use('basic')
    expect(e5.scalings()).toEqual([['BASIC', 1.1]])
  })

  it('once per debuffed enemy on the Ultimate, and is not an attack (Additional parts)', () => {
    const t = setup({ eidolon: 6, enemyCount: 3 })
    const calls: boolean[][] = []
    t.battle.timeline.bus.on('attackResolved', (a) => calls.push(a.parts.map((p) => p.additional === true)))
    t.ult()
    expect(t.dealt.filter((d) => d.scaling === 0.4)).toHaveLength(3)
    expect(calls).toEqual([[false], [true, true, true]])
  })

  it('at an uncertain debuff, priced only in the states that have it', () => {
    const t = setup({ eidolon: 6 })
    t.battle.applyDebuff({ id: 'other', target: t.battle.primary, source: 'pela', chance: 0.25 })
    t.use('basic')
    expect(t.dealt[1]!.scaling).toBeCloseTo(0.1, 12)
    expect(t.dealt[1]!.damage).toBeCloseTo(100, 9)
  })

  it('sees a debuff the attack itself left (the light cone), so it follows a clean Basic ATK', () => {
    const t = setup({ eidolon: 6, lightCone: true })
    t.use('basic')
    expect(t.scalings()).toEqual([['BASIC', 1.1], ['BASIC', 0.4]])
    expect(t.energy()).toBe(31)
  })
})

describe('Pela: Technique', () => {
  it('with techniques on, DEF -20% on every enemy for 2 turns, injected for her and teammates; no damage', () => {
    const t = setup({ enemyCount: 3, others: [ally()] })
    t.start(true)
    for (const enemy of t.ids) expect(t.on(enemy)).toEqual([expect.objectContaining({ id: 'pela.technique_def:pela', debuff: true, turnsLeft: 2 })])
    expect(t.dealt).toEqual([])
    const buff = { stat: 'DEF_PEN', value: 0.2, target: 'team', label: "Pela's Technique" }
    t.use('basic')
    expect(t.own().injectedBuffs).toEqual([buff])
    t.use('basic', 'ally')
    expect(t.mate().injectedBuffs).toEqual([buff])
  })

  it('with techniques off, nothing', () => {
    const t = setup()
    t.start(false)
    expect(t.on(t.battle.primary)).toEqual([])
    t.use('basic')
    expect(t.own().injectedBuffs).toBeUndefined()
  })

  it('a run honours the member\'s setting', () => {
    const t = setup({ cycles: 1, start: { energy: 0, skillPoints: 3, techniques: true } })
    const applied: string[] = []
    t.battle.timeline.bus.on('modifierApplied', ({ modifier }) => applied.push(modifier.id))
    t.battle.run()
    expect(applied).toContain('pela.technique_def:pela')
  })
})

describe('Pela: what never happens here', () => {
  it('E1 and E2: the Skill removes no buff, so no SPD, no Wipe Out bonus, no energy beyond the usual', () => {
    const t = setup({ eidolon: 2 })
    t.use('skill')
    t.use('basic')
    expect(t.energy()).toBe(50)
    expect(t.battle.timeline.modifiers.on('pela')).toEqual([])
    expect(t.requests.every((r) => r.attacker.characterConditionals?.skillRemovedBuff === false)).toBe(true)
  })
})

describe('Pela: ability and trace levels (K15, K15a)', () => {
  const low = { abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } }

  it('multiples follow the table', () => {
    const t = setup({ levels: low })
    t.use('basic')
    t.use('skill')
    t.ult()
    expect(t.scalings()).toEqual([['BASIC', 0.5], ['SKILL', 1.05], ['ULT', 0.6]])
    // Talent at level 1 is 5 energy.
    expect(t.energy()).toBe(10)
  })

  it('a lower Ultimate level takes DEF_PEN back from Fribbels\' maximum, only while Exposed is on, for her and teammates', () => {
    const t = setup({ levels: low, others: [ally()] })
    t.use('basic', 'ally')
    expect(t.mate().injectedBuffs).toBeUndefined()
    t.ult()
    t.use('basic', 'ally')
    expect(t.mate().injectedBuffs).toEqual([expect.objectContaining({ stat: 'DEF_PEN', target: 'team' })])
    expect(t.mate().injectedBuffs![0]!.value).toBeCloseTo(0.3 - 0.4, 12)
    expect(t.own().injectedBuffs![0]!.value).toBeCloseTo(0.3 - 0.4, 12)
  })

  it('Bash locked: the switch stays (E6 needs it) and 20% is taken back', () => {
    const t = setup({ eidolon: 6, levels: { majorTraces: [false, true, true] } })
    debuffIt(t.battle)
    t.use('basic')
    expect(t.own().attacker.characterConditionals!.enemyDebuffed).toBe(true)
    expect(t.own().injectedBuffs).toEqual([{ stat: 'DMG_PERCENT', value: -0.2, target: 'self', label: 'Pela without Bash' }])
    expect(t.scalings()).toEqual([['BASIC', 1.1], ['BASIC', 0.4]])
  })
})

describe('Pela with Acheron: her debuffs feed Slashed Dream', () => {
  const dream = (t: ReturnType<typeof setup>) => t.battle.member('acheron').instance.quantities!.slashed_dream!() as number
  const knots = (t: ReturnType<typeof setup>) => t.battle.member('acheron').instance.quantities!.crimson_knots!() as number
  const pair = (options: Options = {}) => setup({ others: [acheron()], ...options })

  it('Ultimate: one stack for the whole action, and the action reports every enemy debuffed for certain', () => {
    const t = pair({ enemyCount: 3 })
    t.ult()
    expect(dream(t)).toBe(1)
    expect(knots(t)).toBe(1)
    expect(t.actions.at(-1)!.debuffed).toEqual(t.ids)
    expect(Object.values(t.actions.at(-1)!.debuffChance)).toEqual([1, 1, 1])
  })

  it('Skill: none below E4, one from the E4 Ice RES reduction (and again when it refreshes)', () => {
    const e0 = pair()
    e0.use('skill')
    expect(dream(e0)).toBe(0)
    const e4 = pair({ eidolon: 4 })
    e4.use('skill')
    e4.use('skill')
    expect(dream(e4)).toBe(2)
  })

  it('the light cone: a Basic ATK ensnares and gives one stack; none while already Ensnared', () => {
    const t = pair({ lightCone: true })
    t.use('basic')
    expect(dream(t)).toBe(1)
    t.use('basic')
    expect(dream(t)).toBe(1)
  })

  it('Ultimate plus the light cone is still one stack', () => {
    const t = pair({ lightCone: true, enemyCount: 3 })
    t.ult()
    expect(dream(t)).toBe(1)
  })

  it('the Technique gives none (not inside an action)', () => {
    const t = pair()
    t.start(true)
    expect(dream(t)).toBe(0)
  })
})

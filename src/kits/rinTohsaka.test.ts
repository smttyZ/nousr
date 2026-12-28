import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels, type MemberLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { CD_MODIFIER, RinTohsaka, rinTohsakaScalings, SPD_MODIFIER, VULNERABILITY_DEBUFF } from './rinTohsaka'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ENEMIES = ['enemy1', 'enemy2', 'enemy3'] as const

/** 1,000 damage per 100% of any hit. */
function fakeKernel() {
  const requests: DamageRequest[] = []
  const hit = [{ damage: 1000, scaling: 1 }]
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, UNIQUE: hit, BREAK: [{ damage: 0 }] })
    },
  }
  return { kernel, requests }
}

/** A stand-in for Archer: his Skill costs 2 and is one 'SKILL' attack; `burst` casts it `n` times inside one action. */
const archerKit = (casts: { n: number }): Kit => ({
  characterId: '1015',
  path: 'Hunt',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => {
    const me = self.key
    const shoot = () => {
      battle.spendSkillPoints(2, me)
      battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    }
    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1, me)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 2,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              for (let i = 0; i < casts.n; i++) shoot()
            }),
        },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

const unit = (characterId: string, eidolon: number) => ({ unit: { characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild })
const member = (key: string, kit: Kit, eidolon = 0, baseSpd = 100, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd },
  kernel: unit(kit.characterId, eidolon),
  ...(levels && { levels }),
})
const rule = (unitKey: string, use: string): Rule => ({ unit: unitKey, use, when: [] })

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  archer?: boolean
  rinSpd?: number
  archerSpd?: number
  levels?: LevelView
  points?: number
  techniques?: boolean
}

function setup(o: Options = {}) {
  const { kernel, requests } = fakeKernel()
  const { eidolon = 0, archer = true, rinSpd = 100, archerSpd = 90, levels, points = 3, techniques = false, ...rest } = o
  const casts = { n: 1 }
  const battle = new Battle({
    members: [member('rin', RinTohsaka, eidolon, rinSpd, levels), ...(archer ? [member('archer', archerKit(casts), 0, archerSpd)] : [])],
    policy: [rule('rin', 'basic'), ...(archer ? [rule('archer', 'basic')] : [])],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: points, techniques },
    kernel,
    ...rest,
  })
  const attacks: { attacker: string, ability: string, parts: HitPart[] }[] = []
  battle.timeline.bus.on('attackResolved', (a) => attacks.push({ attacker: a.attacker, ability: a.ability, parts: [...a.parts] }))
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const rin = battle.member('rin').instance
  const q = (name: string) => rin.quantities![name]!()
  const use = (name: string, who = 'rin') => battle.member(who).instance.actions[name]!.use()
  const conditionals = () => rin.attackerState('enemy1').characterConditionals!
  const teammate = (who: string, enemy = 'enemy1') => rin.teammateState(battle.member(who), enemy)
  const start = () => rin.onBattleStart!({ techniques })
  /** Sets the energy so the Ultimate can be used, then uses it. */
  const ult = () => {
    battle.party.setEnergy('rin', 160)
    use('ultimate')
  }
  const joints = () => actions.filter((a) => a.action === 'joint_attack')
  return { battle, requests, attacks, dealt, actions, rin, q, use, ult, conditionals, teammate, start, joints, casts }
}

const bounces = (parts: HitPart[]) => parts.find((p) => p.shape === 'bounce') as Extract<HitPart, { shape: 'bounce' }> | undefined

describe('Gem Magecraft', () => {
  it('starts with 20 Gem Energy, 30 with the Technique', () => {
    const a = setup()
    a.start()
    expect(a.q('gem_energy')).toBe(20)
    const b = setup({ techniques: true })
    b.start()
    expect(b.q('gem_energy')).toBe(30)
  })

  it('gains 1 Gem per point consumed or recovered by an ally, recovery over the limit included', () => {
    const t = setup({ points: 5 })
    t.battle.spendSkillPoints(2, 'archer')
    expect(t.q('gem_energy')).toBe(2)
    t.battle.gainSkillPoints(1, 'archer')
    expect(t.q('gem_energy')).toBe(3)
    t.battle.gainSkillPoints(4, 'rin') // at 4 of a limit of 7: 3 fit, 1 is lost
    expect(t.q('gem_energy')).toBe(7)
    t.battle.gainSkillPoints(1, 'rin') // all of it lost
    expect(t.q('gem_energy')).toBe(8)
  })

  it('ignores points moved by no ally, caps at 999, and stops when she is downed', () => {
    const t = setup({ points: 3 })
    t.battle.spendSkillPoints(1, undefined)
    t.battle.gainSkillPoints(1, 'enemy1')
    expect(t.q('gem_energy')).toBe(0)
    t.battle.gainSkillPoints(2000, 'rin')
    expect(t.q('gem_energy')).toBe(999)
    const d = setup()
    d.battle.party.takeDamage('rin', 2_000_000, 'enemy1')
    d.battle.spendSkillPoints(1, 'archer')
    expect(d.q('gem_energy')).toBe(0)
    expect(d.battle.timeline.modifiers.has('archer', CD_MODIFIER)).toBe(false)
  })

  it('gives CRIT DMG to the ally that moved the points, only to that one', () => {
    const t = setup()
    expect(t.teammate('archer').characterConditionals!.talentCdBuff).toBe(false)
    expect(t.conditionals().talentCdBuff).toBe(false)
    t.battle.spendSkillPoints(1, 'archer')
    expect(t.teammate('archer').characterConditionals!.talentCdBuff).toBe(true)
    expect(t.conditionals().talentCdBuff).toBe(false)
    t.battle.gainSkillPoints(1, 'rin')
    expect(t.conditionals().talentCdBuff).toBe(true)
  })

  it('E4: her own stacks twice (never a teammate); E0 does not', () => {
    const t = setup({ eidolon: 4, points: 6 })
    t.battle.spendSkillPoints(1, 'rin')
    expect(t.conditionals().e4TalentCdStacks).toBe(false)
    t.battle.spendSkillPoints(1, 'rin')
    t.battle.spendSkillPoints(1, 'rin')
    expect(t.q('crit_dmg_stacks')).toBe(2)
    expect(t.conditionals().e4TalentCdStacks).toBe(true)
    t.battle.spendSkillPoints(1, 'archer')
    t.battle.spendSkillPoints(1, 'archer')
    expect(t.battle.timeline.modifiers.get('archer', CD_MODIFIER)!.stacks).toBe(1)
    const e0 = setup()
    e0.battle.spendSkillPoints(1, 'rin')
    e0.battle.spendSkillPoints(1, 'rin')
    expect(e0.q('crit_dmg_stacks')).toBe(1)
  })
})

describe('Skill', () => {
  it('normal: 1 Skill Point, 180% to the primary, +30 energy', () => {
    const t = setup({ archer: false })
    t.use('skill')
    expect(t.actions.at(-1)!.action).toBe('skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.party.get('rin').energy).toBe(30)
    expect(t.attacks.at(-1)!.parts).toEqual([{ shape: 'single', scaling: 1.8, hit: 0, toughness: 60 }])
    expect(t.dealt.at(-1)!.damage).toBeCloseTo(1800, 6)
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({ enhancedSkill: false, skillBounces: 0 })
  })

  it('cannot be used with 0 Skill Points unless enhanced', () => {
    const t = setup({ archer: false, points: 0 })
    expect(t.rin.actions.skill!.canUse()).toBe(false)
    t.start() // 20 Gem Energy
    expect(t.rin.actions.skill!.canUse()).toBe(true)
  })

  it('is enhanced at 15 Gem Energy or 7 Skill Points, not below', () => {
    const gems = setup({ points: 0 })
    gems.battle.gainSkillPoints(14, 'rin') // 14 Gems, 7 points
    gems.battle.spendSkillPoints(1, undefined)
    expect(gems.q('enhanced')).toBe(false)
    gems.battle.gainSkillPoints(1, 'rin')
    expect(gems.q('enhanced')).toBe(true)

    const points = setup({ points: 5 })
    points.battle.gainSkillPoints(1, undefined)
    expect(points.q('enhanced')).toBe(false)
    points.battle.gainSkillPoints(1, undefined)
    expect(points.q('gem_energy')).toBe(0)
    expect(points.q('enhanced')).toBe(true)

    const g15 = setup({ points: 0 })
    g15.battle.gainSkillPoints(15, 'rin')
    g15.battle.spendSkillPoints(3, undefined)
    expect(g15.q('enhanced')).toBe(true)
  })

  it('enhanced: converts points down to 2 (2 + 1 Gems each), then 1 bounce per 3 Gems', () => {
    const t = setup({ archer: false, points: 5 })
    t.start() // 20 Gems
    t.use('skill')
    // 3 points converted: 20 + 3 x 3 = 29 Gems: 9 bounces, 2 left. No Skill Point of its own.
    expect(t.battle.skillPoints).toBe(2)
    expect(t.q('gem_energy')).toBe(2)
    expect(t.actions.at(-1)!.action).toBe('enhanced_skill')
    const parts = t.attacks.at(-1)!.parts
    expect(parts[0]).toEqual({ shape: 'aoe', scaling: 0.9, hit: 0, toughness: 60, toughnessHits: [0.25, 0.25, 0.25, 0.25] })
    expect(parts[1]).toEqual({ shape: 'bounce', scaling: 0.9, hits: 9, hit: 0, toughness: 6 })
    // 3 enemies x 90% + 9 x 90%.
    expect(t.actions.at(-1)!.damage).toBeCloseTo(10800, 6)
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({
      enhancedSkill: true,
      skillBounces: 9,
      enhancedSkillSpConsumed: 3,
      talentCdBuff: true,
    })
  })

  it('a fraction of a point is consumed down to exactly 2', () => {
    const t = setup({ archer: false, points: 3 })
    t.start()
    t.battle.gainSkillPoints(0.5, undefined)
    t.use('skill')
    expect(t.battle.skillPoints).toBeCloseTo(2, 9)
    // 20 + 1.5 x 3 = 24.5 Gems: 8 bounces, 0.5 left.
    expect(bounces(t.attacks.at(-1)!.parts)!.hits).toBe(8)
    expect(t.q('gem_energy')).toBeCloseTo(0.5, 9)
  })

  it.each([3, 4, 5, 6])('a free copy that turns out enhanced converts no points and ends (%d points before her Skill)', (points) => {
    // Cerydra's Coup de Main: the Skill spends a point, which lifts 14 Gems to 15, and the free copy after it is the Enhanced Skill.
    const t = setup({ archer: false, policy: [rule('rin', 'skill')] })
    t.use('skill') // the 20 Gems she starts with
    const { battle } = t
    // 1 Gem for each point an ally spends, up to 14.
    while (Number(t.q('gem_energy')) < 14) {
      battle.gainSkillPoints(1, undefined)
      battle.spendSkillPoints(1, 'rin')
    }
    battle.gainSkillPoints(points - battle.skillPoints, undefined)
    expect(t.q('gem_energy')).toBeCloseTo(14, 9)
    expect(battle.skillPoints).toBe(points)

    let spends = 0
    const spend = battle.spendSkillPoints.bind(battle)
    battle.spendSkillPoints = (n, by) => {
      // Fails instead of hanging if the loop is ever endless again.
      if (++spends > 100) throw new Error('the free copy keeps spending')
      spend(n, by)
    }
    let copied = false
    battle.timeline.bus.on('actionUsed', (a) => {
      if (copied || a.actor !== 'rin') return
      copied = true
      expect(battle.repeatAction('rin')).toBe(true)
    })
    // One turn of hers, so that there is an action to repeat.
    const inTurn = battle as unknown as { using: { unit: string, action: string } | undefined }
    inTurn.using = { unit: 'rin', action: 'skill' }
    t.use('skill')

    expect(t.actions.slice(-2).map((x) => x.action)).toEqual(['skill', 'enhanced_skill'])
    // The Skill's own point, and nothing for the copy. 15 Gems are 5 bounces.
    expect(battle.skillPoints).toBe(points - 1)
    expect(bounces(t.attacks.at(-1)!.parts)!.hits).toBe(5)
    expect(t.q('gem_energy')).toBeCloseTo(0, 9)
  })

  it('at most 33 bounces; the rest of the Gems stays', () => {
    const t = setup({ archer: false, points: 2 })
    t.battle.gainSkillPoints(110, 'rin')
    t.battle.spendSkillPoints(5, undefined)
    t.use('skill')
    expect(bounces(t.attacks.at(-1)!.parts)!.hits).toBe(33)
    expect(t.q('gem_energy')).toBe(11)
  })
})

describe('E1 Shadow Gem', () => {
  const primed = (eidolon: number, gemsGained: number) => {
    const t = setup({ eidolon, archer: false, points: 0 })
    t.battle.gainSkillPoints(gemsGained, 'rin') // 7 fit; every point is a Gem
    t.battle.spendSkillPoints(7, undefined)
    return t
  }

  it('30 consumed by bounces gives that much Shadow Gem; 29 gems (27 consumed) does not; E0 never', () => {
    const t = primed(1, 30)
    t.use('skill')
    expect(t.q('shadow_gem')).toBe(30)
    const under = primed(1, 29)
    under.use('skill')
    expect(under.q('shadow_gem')).toBe(0)
    const e0 = primed(0, 60)
    e0.use('skill')
    expect(e0.q('shadow_gem')).toBe(0)
  })

  it('a Shadow Gem Skill converts no points, keeps the Gems, uses all Shadow Gem and gives none back', () => {
    const t = primed(1, 32)
    t.use('skill') // 10 bounces, 2 Gems left, 30 Shadow Gem
    t.battle.gainSkillPoints(5, undefined)
    expect(t.q('enhanced')).toBe(true)
    t.use('skill')
    expect(t.battle.skillPoints).toBe(5)
    expect(t.q('gem_energy')).toBe(2)
    expect(t.q('shadow_gem')).toBe(0)
    expect(bounces(t.attacks.at(-1)!.parts)!.hits).toBe(10)
    expect(t.q('enhanced')).toBe(false)
  })
})

describe('Ultimate', () => {
  it('recovers 1 point, gives 12 Gems (+1 from the point), hits 600% / 200%, +5 energy', () => {
    const t = setup({ archer: false })
    t.ult()
    expect(t.battle.skillPoints).toBe(4)
    expect(t.q('gem_energy')).toBe(13)
    expect(t.battle.party.get('rin').energy).toBe(5)
    expect(t.dealt.slice(-3).map((d) => [d.enemy, Math.round(d.damage)])).toEqual([['enemy1', 2000], ['enemy2', 6000], ['enemy3', 2000]])
    expect(t.attacks.at(-1)!.parts.map((p) => p.toughness)).toEqual([60, 90, 60])
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
  })

  it('cannot be used below 160 energy', () => {
    const t = setup()
    t.battle.party.setEnergy('rin', 159)
    expect(t.rin.actions.ultimate!.canUse()).toBe(false)
  })

  it('puts the Vulnerability on every enemy before the damage, 3 enemy turns', () => {
    const t = setup({ archer: false })
    expect(t.conditionals().ultDmgTakenDebuff).toBe(false)
    t.ult()
    for (const id of ENEMIES) {
      const m = t.battle.timeline.modifiers.get(id, VULNERABILITY_DEBUFF)!
      expect(m.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
      expect(m.debuff).toBe(true)
    }
    expect(t.requests.at(-1)!.attacker.characterConditionals!.ultDmgTakenDebuff).toBe(true)
    expect(t.teammate('rin', 'enemy3').characterConditionals!.ultDmgTakenDebuff).toBe(true)
    expect(t.actions.at(-1)!.debuffed).toHaveLength(3)
  })

  it('E6: 24 more Gems and 1 extra turn', () => {
    const t = setup({ eidolon: 6, archer: false })
    t.ult()
    expect(t.q('gem_energy')).toBe(37)
    expect(t.battle.timeline.pendingExtraTurns()).toEqual(['rin'])
  })
})

describe('Traces and eidolons', () => {
  it('B1 raises the limit to 7 while she stands; locked it does not', () => {
    const t = setup()
    expect(t.battle.maxSkillPoints).toBe(7)
    expect(t.conditionals().elegantConduct).toBe(true)
    expect(t.teammate('archer').characterConditionals!.elegantConduct).toBe(true)
    t.battle.party.takeDamage('rin', 2_000_000, 'enemy1')
    expect(t.battle.maxSkillPoints).toBe(5)
    expect(t.teammate('archer').characterConditionals).toMatchObject({ elegantConduct: false, e2Buffs: false, talentCdBuff: false })
  })

  it('B2: SPD +20% for 3 turns at battle start and after an Enhanced Skill only', () => {
    const t = setup({ archer: false, points: 5 })
    t.start()
    const spd = () => t.battle.timeline.modifiers.get('rin', SPD_MODIFIER)
    expect(spd()!.spdPct).toBe(0.2)
    expect(spd()!.duration).toMatchObject({ turns: 3, tick: 'turnEnd' })
    expect(t.conditionals().ladylikePoise).toBe(true)
    t.battle.timeline.modifiers.remove('rin', SPD_MODIFIER)
    t.use('skill') // enhanced (20 Gems)
    expect(spd()).toBeDefined()
    t.battle.timeline.modifiers.remove('rin', SPD_MODIFIER)
    t.use('skill') // normal
    expect(spd()).toBeUndefined()
    expect(t.conditionals().ladylikePoise).toBe(false)
  })

  it('major traces locked: no limit raise, no SPD, no Ultimate Gems', () => {
    const table = loadLevelTable('1508', 0)!
    const locked: MemberLevels = { ...maxLevels(table, 0), majorTraces: [false, false, false] }
    const t = setup({ archer: false, levels: new LevelView(table, locked, 0) })
    t.start()
    expect(t.battle.maxSkillPoints).toBe(5)
    expect(t.conditionals().elegantConduct).toBe(false)
    expect(t.battle.timeline.modifiers.has('rin', SPD_MODIFIER)).toBe(false)
    t.ult()
    expect(t.q('gem_energy')).toBe(21)
  })

  it('ability levels scale the multiples and inject the CRIT DMG and Vulnerability differences', () => {
    const table = loadLevelTable('1508', 0)!
    const low: MemberLevels = { ...maxLevels(table, 0), abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } }
    const t = setup({ levels: new LevelView(table, low, 0), points: 3 })
    t.use('skill')
    expect(t.attacks.at(-1)!.parts[0]!.scaling).toBeCloseTo(0.9, 9)
    t.use('basic')
    expect(t.attacks.at(-1)!.parts[0]!.scaling).toBeCloseTo(0.5, 9)
    t.ult()
    expect(t.attacks.at(-1)!.parts.map((p) => p.scaling)).toEqual([expect.closeTo(1, 9), expect.closeTo(3, 9), expect.closeTo(1, 9)])
    const own = t.rin.attackerState('enemy1').injectedBuffs!
    expect(own.find((b) => b.stat === 'CRIT_DMG')).toMatchObject({ target: 'self' })
    expect(own.find((b) => b.stat === 'CRIT_DMG')!.value).toBeCloseTo(0.35 - 0.7, 9)
    expect(own.find((b) => b.stat === 'VULNERABILITY')!.value).toBeCloseTo(0.1 - 0.2, 9)
    t.battle.spendSkillPoints(1, 'archer')
    const theirs = t.teammate('archer').injectedBuffs!
    expect(theirs.map((b) => [b.stat, b.target])).toEqual([['CRIT_DMG', 'team'], ['VULNERABILITY', 'team']])
    // Enhanced and joint multiples.
    t.battle.gainSkillPoints(20, 'rin')
    t.use('skill')
    expect(t.attacks.at(-1)!.parts.map((p) => p.scaling)).toEqual([expect.closeTo(0.45, 9), expect.closeTo(0.45, 9)])
    t.battle.spendSkillPoints(t.battle.skillPoints - 2, undefined)
    t.use('skill', 'archer')
    expect(t.attacks.slice(-2).map((a) => a.parts[0]!.scaling)).toEqual([expect.closeTo(1.5, 9), expect.closeTo(1.5, 9)])
  })

  it('nothing is injected at maximum level', () => {
    const t = setup()
    t.battle.spendSkillPoints(1, 'rin')
    t.ult()
    expect(t.rin.attackerState('enemy1').injectedBuffs).toEqual([])
    expect(t.teammate('rin').injectedBuffs).toEqual([])
  })

  it('E3 and E5 raise the multiples', () => {
    expect(rinTohsakaScalings(2)).toMatchObject({ basic: 1, skill: 1.8, enhancedAoe: 0.9, bounce: 0.9, ultMain: 6, critDmg: 0.7 })
    expect(rinTohsakaScalings(3)).toMatchObject({ basic: 1.1, skill: 1.98, enhancedAoe: 0.99, bounce: 0.99, ultMain: 6, joint: 3 })
    expect(rinTohsakaScalings(5)).toMatchObject({ ultMain: 6.6, ultOther: 2.2, vulnerability: 0.22, critDmg: 0.77, joint: 3.3 })
  })
})

describe('Freeform Tohsaka Style', () => {
  it('after Archer Skill at 3 points or fewer: both halves, +4 points, +10 energy', () => {
    const t = setup({ points: 5 })
    t.use('skill', 'archer') // 3 left
    expect(t.joints()).toHaveLength(1)
    expect(t.joints()[0]).toMatchObject({ actor: 'rin', kind: 'followUp' })
    const [rins, archers] = t.attacks.slice(-2)
    expect(rins).toEqual({ attacker: 'rin', ability: 'UNIQUE', parts: [{ shape: 'aoe', scaling: 3, hit: 0, toughness: 60, toughnessHits: [0.2, 0.2, 0.2, 0.2, 0.2] }] })
    expect(archers).toEqual({ attacker: 'archer', ability: 'UNIQUE', parts: [{ shape: 'aoe', scaling: 3, hit: 0 }] })
    expect(t.battle.skillPoints).toBe(7)
    expect(t.battle.party.get('rin').energy).toBe(10)
    expect(t.q('crit_dmg_stacks')).toBe(1)
  })

  it('not when exactly 4 points are left', () => {
    const t = setup({ points: 6 })
    t.use('skill', 'archer')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.joints()).toHaveLength(0)
  })

  it('not with 4 points left before the 5th cast, and on the 5th cast whatever the points', () => {
    const t = setup({ points: 7 })
    for (let i = 0; i < 4; i++) {
      t.use('skill', 'archer')
      expect(t.joints()).toHaveLength(0)
      t.battle.gainSkillPoints(2, undefined)
    }
    expect(t.battle.skillPoints).toBe(7)
    t.use('skill', 'archer')
    expect(t.joints()).toHaveLength(1)
  })

  it('counts each cast of one action', () => {
    const t = setup({ points: 7 })
    t.casts.n = 5
    t.battle.raiseMaxSkillPoints('test', 20)
    t.battle.gainSkillPoints(7, undefined)
    t.use('skill', 'archer')
    expect(t.battle.skillPoints).toBeGreaterThan(3)
    expect(t.joints()).toHaveLength(1)
  })

  it('the count restarts after the 5th cast, on his Basic and at the start of his turn', () => {
    const reset = (how: (t: ReturnType<typeof setup>) => void) => {
      const t = setup({ points: 7 })
      t.battle.raiseMaxSkillPoints('test', 20)
      t.battle.gainSkillPoints(20, undefined)
      t.casts.n = 4
      t.use('skill', 'archer')
      how(t)
      t.casts.n = 1
      t.use('skill', 'archer')
      return t.joints().length
    }
    expect(reset(() => {})).toBe(1)
    expect(reset((t) => t.use('basic', 'archer'))).toBe(0)
    expect(reset((t) => t.battle.timeline.bus.emit('turnStart', { unit: 'archer', serial: 9, index: 1, at: 0, cycle: 1 }))).toBe(0)
    expect(reset((t) => t.battle.timeline.bus.emit('turnStart', { unit: 'archer', serial: 9, index: 1, at: 0, cycle: 1, extra: true }))).toBe(1)
    const t = setup({ points: 7 })
    t.battle.raiseMaxSkillPoints('test', 20)
    t.battle.gainSkillPoints(20, undefined)
    t.casts.n = 5
    t.use('skill', 'archer')
    t.battle.timeline.bus.emit('turnEnd', { unit: 'rin', serial: 1, index: 1, at: 0, cycle: 1 })
    t.casts.n = 1
    t.use('skill', 'archer')
    expect(t.joints()).toHaveLength(1)
  })

  it('once until her turn ends; his turn end does not reset it; his Basic does not trigger it', () => {
    const t = setup({ points: 3 })
    t.use('basic', 'archer')
    t.battle.spendSkillPoints(2, undefined)
    t.use('basic', 'archer')
    expect(t.joints()).toHaveLength(0)
    t.battle.gainSkillPoints(1, undefined)
    t.use('skill', 'archer')
    expect(t.joints()).toHaveLength(1)
    t.battle.spendSkillPoints(t.battle.skillPoints - 2, undefined)
    expect(t.q('joint_available')).toBe(false)
    t.battle.timeline.bus.emit('turnEnd', { unit: 'archer', serial: 1, index: 1, at: 0, cycle: 1 })
    t.use('skill', 'archer')
    expect(t.joints()).toHaveLength(1)
    t.battle.gainSkillPoints(2, undefined)
    t.battle.timeline.bus.emit('turnEnd', { unit: 'rin', serial: 2, index: 1, at: 0, cycle: 1 })
    t.use('skill', 'archer')
    expect(t.joints()).toHaveLength(2)
  })

  it('not with her downed, and not for another character than Archer', () => {
    const t = setup()
    t.battle.party.takeDamage('rin', 2_000_000, 'enemy1')
    t.use('skill', 'archer')
    expect(t.joints()).toHaveLength(0)
    const none = setup({ archer: false })
    none.use('skill')
    expect(none.joints()).toHaveLength(0)
    expect(none.q('joint_available')).toBe(false)
  })
})

describe('in a run', () => {
  it('Rin and a stand-in Archer play a cycle: the Joint Follow-Up appears and the modifiers count down', () => {
    const casts = { n: 1 }
    const battle = new Battle({
      members: [member('rin', RinTohsaka, 0, 134), member('archer', archerKit(casts), 0, 120)],
      policy: [rule('rin', 'skill'), rule('rin', 'basic'), rule('archer', 'skill'), rule('archer', 'basic')],
      profile,
      enemyCount: 3,
      weaknesses: 'all',
      cycles: 3,
      start: { energy: 0.5, skillPoints: 3, techniques: true },
      kernel: fakeKernel().kernel,
    })
    const names: string[] = []
    const cd: boolean[] = []
    battle.timeline.bus.on('actionUsed', (a) => names.push(a.action))
    battle.timeline.bus.on('turnEnd', (t) => {
      if (t.unit === 'archer') cd.push(battle.timeline.modifiers.has('archer', CD_MODIFIER))
    })
    battle.run()
    expect(names).toContain('enhanced_skill')
    expect(names).toContain('joint_attack')
    expect(cd.length).toBeGreaterThan(0)
  })

  it('the CRIT DMG buff counts down on the holder turns only, not the turn it is gained in', () => {
    const battle = new Battle({
      members: [member('rin', RinTohsaka, 0, 100), member('pal', archerKit({ n: 1 }), 0, 100)],
      policy: [rule('pal', 'basic'), rule('rin', 'basic')],
      profile,
      enemyCount: 1,
      weaknesses: 'all',
      cycles: 5,
      start: { energy: 0, skillPoints: 3, techniques: false },
      kernel: fakeKernel().kernel,
    })
    const pal = battle.member('pal').instance
    const basic = pal.actions.basic!
    let turns = 0
    const after: boolean[] = []
    // Only the first of pal's turns moves a Skill Point.
    pal.actions.basic = { ...basic, use: () => (turns++ === 0 ? basic.use() : undefined) }
    battle.timeline.bus.on('turnStart', (t) => {
      if (t.unit === 'pal') after.push(battle.timeline.modifiers.has('pal', CD_MODIFIER))
    })
    battle.run()
    // Turn 1 gains it; up at the start of turns 2 and 3, gone at turn 4.
    expect(after.slice(0, 4)).toEqual([false, true, true, false])
  })
})

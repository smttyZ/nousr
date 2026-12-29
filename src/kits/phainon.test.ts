import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { loadLevelTable, LevelView, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { khaslanaId, Phainon, phainonModifierIds, phainonScalings } from './phainon'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ids = phainonModifierIds('ph')
const HP = 4000
const KHASLANA_HP = 9000
const ALLY_HP = 100_000

/** Per 100% of a multiple: 1,000 damage. Khaslana's Max HP is higher, as Fribbels' HP_P makes it. */
function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const khaslana = request.attacker.characterConditionals?.transformedState === true
      return fakeResult(
        { BASIC: [{ damage: 1000, scaling: 1 }], SKILL: [{ damage: 1000, scaling: 1 }], FUA: [{ damage: 1000, scaling: 1 }], ULT: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 0, scaling: 0 }] },
        { ATK: 0, DEF: 0, HP: khaslana ? KHASLANA_HP : HP, SPD: 100, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 },
      )
    },
  }
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (name: string, kind: 'basic' | 'skill' | 'ultimate', body: (target: string) => void) => ({
      kind,
      canUse: () => true,
      use: (target = 'ph') => battle.performAction(self.key, name, kind, () => body(target)),
    })
    return {
      actions: {
        basic: act('basic', 'basic', () => {}),
        buff: act('buff', 'skill', (t) => battle.timeline.modifiers.apply({ id: 'ally.buff', target: t, source: self.key })),
        heal: act('heal', 'skill', (t) => battle.party.heal(t, 100, self.key)),
        shield: act('shield', 'skill', (t) => battle.party.setShield(t, 'ally.shield', 500, self.key)),
        energy: act('energy', 'skill', (t) => {
          battle.party.gainEnergy(t, 2, { fixed: true })
          battle.party.gainEnergy(t, 2, { fixed: true })
        }),
        advance: act('advance', 'skill', (t) => battle.timeline.advance(t, 0.1)),
        all: act('all', 'skill', (t) => {
          battle.party.heal(t, 100, self.key)
          battle.timeline.modifiers.apply({ id: 'ally.buff', target: t, source: self.key })
        }),
        nothing: act('nothing', 'skill', () => {}),
        ultimate: act('ultimate', 'ultimate', () => {}),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

interface Options {
  eidolon?: number
  enemies?: number
  techniques?: boolean
  baseSpd?: number
  policy?: Rule[]
  levels?: LevelView
  cycles?: number
}

function setup(options: Options = {}) {
  const requests: DamageRequest[] = []
  const e = options.eidolon ?? 0
  const ph: MemberSetup = {
    key: 'ph',
    kit: Phainon,
    eidolon: e,
    affinitiveEidolon: false,
    stats: { maxHp: HP, def: 1000, baseSpd: options.baseSpd ?? 100 },
    kernel: { unit: { characterId: '1408', lightConeId: 'x', eidolon: e, superimposition: 1 }, build: noBuild },
    ...(options.levels && { levels: options.levels }),
  }
  const ally = (key: string, baseSpd: number): MemberSetup => ({
    key,
    kit: Ally,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: ALLY_HP, def: 1000, baseSpd },
    kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  })
  const members = [ph, ally('a', 90), ally('b', 80)]
  const arg: BattleSetup = {
    members,
    policy: options.policy ?? members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: options.enemies ?? 3,
    weaknesses: 'all',
    cycles: options.cycles ?? 2,
    start: { energy: 0, skillPoints: 3, techniques: options.techniques ?? false },
    kernel: makeKernel(requests),
  }
  const battle = new Battle(arg)
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })
  const ph_ = battle.member('ph').instance
  const q = (name: string) => ph_.quantities![name]!()
  const use = (who: string, action: string, target?: string) => battle.member(who).instance.actions[action]!.use(target)
  const total = (ability: string) => dealt.filter((d) => d.ability === ability).reduce((sum, d) => sum + d.damage, 0)
  const has = (id: string, unit = 'ph') => battle.timeline.modifiers.has(unit, id)
  /** Coreflame up to 12 (and `extra` overflow) by Skills, with Skill Points supplied. */
  const fill = (extra = 0) => {
    while ((q('coreflame') as number) < 12 + extra) {
      battle.gainSkillPoints(2)
      use('ph', 'skill')
    }
  }
  const transform = () => {
    fill()
    use('ph', 'ultimate')
  }
  /** Runs one timeline step with the given take-turn (members act through the battle's policy otherwise). */
  const turns = (stopWhen: () => boolean, max = 60) => {
    const run = (battle as unknown as { takeTurn(t: unknown): void }).takeTurn.bind(battle)
    for (let i = 0; i < max && !stopWhen(); i++) battle.timeline.step((t) => run(t))
  }
  const enemyTurn = (enemy: string) => {
    battle.timeline.bus.emit('turnEnd', { unit: enemy, serial: 1000, index: 1, at: 0, cycle: 1 })
  }
  return { battle, requests, dealt, actions, q, use, total, has, fill, transform, turns, enemyTurn }
}
type T = ReturnType<typeof setup>
const state = (t: T) => t.battle.member('ph').instance.attackerState('enemy1')
const injected = (t: T, stat: string) => (state(t).injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((s, b) => s + b.value, 0)
const conditionals = (t: T) => state(t).characterConditionals!

describe('Coreflame', () => {
  it('starts at 1 (B1), 7 at E6, and the Skill adds 2 for 1 SP', () => {
    expect(setup().q('coreflame')).toBe(1)
    expect(setup({ eidolon: 6 }).q('coreflame')).toBe(7)
    const t = setup()
    const sp = t.battle.skillPoints
    t.use('ph', 'skill')
    expect(t.q('coreflame')).toBe(3)
    expect(t.q('energy')).toBe(3)
    expect(t.battle.skillPoints).toBe(sp - 1)
  })

  it('overflows by 3 at most, without limit at E6', () => {
    const t = setup()
    t.fill(3)
    t.battle.gainSkillPoints(2)
    t.use('ph', 'skill')
    expect(t.q('coreflame')).toBe(15)
    const six = setup({ eidolon: 6 })
    six.fill(10)
    expect(six.q('coreflame') as number).toBeGreaterThanOrEqual(22)
  })

  it('the Ultimate needs 12', () => {
    const t = setup()
    const ult = t.battle.member('ph').instance.actions.ultimate!
    for (let i = 0; i < 5; i++) {
      t.battle.gainSkillPoints(2)
      t.use('ph', 'skill')
    }
    expect(t.q('coreflame')).toBe(11)
    expect(ult.canUse()).toBe(false)
    t.fill()
    expect(ult.canUse()).toBe(true)
  })

  it('a teammate ability on him gives 1 per ability and the CRIT DMG buff, one that does not touch him gives neither', () => {
    for (const action of ['buff', 'heal', 'shield', 'advance', 'all']) {
      const t = setup()
      t.use('a', action)
      expect(t.q('coreflame'), action).toBe(2)
      expect(t.has(ids.talentCd), action).toBe(true)
      expect(t.battle.timeline.modifiers.get('ph', ids.talentCd)!.turnsLeft).toBe(3)
      expect(conditionals(t).cdBuff).toBe(true)
    }
    const t = setup()
    t.use('a', 'nothing')
    t.use('a', 'buff', 'b')
    expect(t.q('coreflame')).toBe(1)
    expect(t.has(ids.talentCd)).toBe(false)
    expect(conditionals(t).cdBuff).toBe(false)
  })

  it('a teammate\'s energy gives 1 for being targeted and 1 more from B2, once per ability, and leaves no energy', () => {
    const t = setup()
    t.use('a', 'energy')
    expect(t.q('coreflame')).toBe(3)
    expect(t.battle.party.get('ph').energy).toBe(0)
  })

  it('an enemy hit gives the chance he was hit', () => {
    const t = setup()
    t.battle.timeline.bus.emit('allyHit', { unit: 'ph', enemy: 'enemy1', attack: 'x', hits: 0.25, damage: 1 })
    expect(t.q('coreflame')).toBe(1.25)
    t.battle.timeline.bus.emit('allyHit', { unit: 'ph', enemy: 'enemy1', attack: 'x', hits: 3, damage: 1 })
    expect(t.q('coreflame')).toBe(2.25)
  })

  it('gains nothing while Khaslana, keeps the overflow, and returns with +3', () => {
    const t = setup()
    t.fill(1)
    const before = t.q('coreflame') as number
    t.use('ph', 'ultimate')
    expect(t.q('coreflame')).toBe(before - 12)
    t.battle.timeline.bus.emit('allyHit', { unit: 'ph', enemy: 'enemy1', attack: 'x', hits: 1, damage: 1 })
    expect(t.q('coreflame')).toBe(before - 12)
    t.turns(() => !t.q('transformed'))
    // Enemy turns after the end may add more, so look at the moment of leaving.
    expect(t.q('coreflame') as number).toBeGreaterThanOrEqual(before - 12 + 3)
  })
})

describe('Heal and Shield (B2)', () => {
  it('give +45% DMG for 4 turns, once per turn', () => {
    for (const action of ['heal', 'shield']) {
      const t = setup()
      t.use('a', action)
      expect(t.battle.timeline.modifiers.get('ph', ids.sustain)!.turnsLeft).toBe(4)
      expect(injected(t, 'DMG_PERCENT')).toBeCloseTo(0.45, 12)
      expect(conditionals(t).sustainDmgBuff).toBe(false)
    }
  })

  it('a second one in the same turn does not refresh it; after a turn ends it does', () => {
    const t = setup()
    t.use('a', 'heal')
    t.battle.timeline.modifiers.remove('ph', ids.sustain)
    t.use('a', 'heal')
    expect(t.has(ids.sustain)).toBe(false)
    t.enemyTurn('enemy1')
    t.use('a', 'heal')
    expect(t.has(ids.sustain)).toBe(true)
  })

  it('his own heal does not give it', () => {
    const t = setup()
    t.battle.party.heal('ph', 10, 'ph')
    expect(t.has(ids.sustain)).toBe(false)
  })

  it('a locked B2 gives neither DMG nor the energy Coreflame', () => {
    const table = loadLevelTable('1408', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.use('a', 'heal')
    expect(t.has(ids.sustain)).toBe(false)
    t.use('a', 'energy')
    expect(t.q('coreflame')).toBe(3)
  })
})

describe('Basic ATK, Skill and levels before the transformation', () => {
  it('Basic 100% (110% at E3) on the primary, +1 SP', () => {
    for (const [eidolon, mult] of [[0, 1], [3, 1.1]] as const) {
      const t = setup({ eidolon })
      const sp = t.battle.skillPoints
      t.use('ph', 'basic')
      expect(t.total('BASIC')).toBeCloseTo(1000 * mult, 9)
      expect(t.battle.skillPoints).toBe(sp + 1)
    }
  })

  it('Skill 300% + 2 x 120% (330% + 2 x 132% at E5) and needs a Skill Point', () => {
    for (const [eidolon, sum] of [[0, 5.4], [5, 5.94]] as const) {
      const t = setup({ eidolon })
      t.use('ph', 'skill')
      expect(t.total('SKILL')).toBeCloseTo(1000 * sum, 9)
      t.battle.spendSkillPoints(t.battle.skillPoints)
      expect(t.battle.member('ph').instance.actions.skill!.canUse()).toBe(false)
    }
  })

  it('lower levels scale the multiples and inject the Talent differences', () => {
    const table = loadLevelTable('1408', 0)!
    const levels = maxLevels(table, 0)
    levels.abilities = { basic: 1, skill: 1, ult: 1, talent: 1 }
    const t = setup({ levels: new LevelView(table, levels, 0) })
    t.use('ph', 'basic')
    expect(t.total('BASIC')).toBeCloseTo(500, 6)
    t.use('a', 'buff')
    const talent = table.abilities.talent!.skills['140804']!.levels
    expect(injected(t, 'CRIT_DMG')).toBeCloseTo(talent[0]![0]! - 0.3, 9)
    t.transform()
    const khaslana = table.abilities.talent!.skills['140805']!.levels
    expect(injected(t, 'ATK_PERCENT')).toBeCloseTo(khaslana[0]![3]! - 0.8, 9)
    expect(injected(t, 'HP_PERCENT')).toBeCloseTo(khaslana[0]![4]! - 2.7, 9)
  })
})

describe('Transforming', () => {
  it('pays 12, gains 4 Scourge, turns on Khaslana and takes the teammates off the field', () => {
    const t = setup()
    t.transform()
    expect(t.q('transformed')).toBe(true)
    expect(t.q('scourge')).toBe(4)
    expect(conditionals(t).transformedState).toBe(true)
    for (const m of ['a', 'b']) {
      expect(t.battle.timeline.isSuspended(m)).toBe(true)
      expect(t.battle.party.isDeparted(m)).toBe(true)
    }
    expect(t.battle.timeline.isSuspended('enemy1')).toBe(false)
    expect(t.battle.member('ph').instance.actions.ultimate!.canUse()).toBe(false)
  })

  it('Max HP rises by what Fribbels says and is taken back', () => {
    const t = setup()
    t.battle.party.consumeHp('ph', 1000)
    t.transform()
    expect(t.battle.party.get('ph').maxHp).toBe(HP + (KHASLANA_HP - HP))
    expect(t.battle.party.get('ph').hp).toBe(HP - 1000 + (KHASLANA_HP - HP))
    t.turns(() => !t.q('transformed'))
    expect(t.battle.party.get('ph').maxHp).toBe(HP)
  })

  it('a teammate does nothing while Khaslana, and can again afterwards', () => {
    const t = setup()
    t.transform()
    const done: string[] = []
    t.battle.timeline.bus.on('actionUsed', ({ actor }) => { if (actor !== 'ph') done.push(actor) })
    t.use('a', 'ultimate')
    t.battle.performAction('b', 'fua', 'followUp', () => done.push('body'))
    expect(done).toEqual([])
    expect(t.q('departed_reactions')).toBe(2)
    t.turns(() => !t.q('transformed'))
    expect(['a', 'b'].map((m) => t.battle.party.isDeparted(m))).toEqual([false, false])
    t.battle.performAction('b', 'fua', 'followUp', () => done.push('body'))
    expect(done).toContain('body')
  })

  it('E1 gives CRIT DMG for 3 turns', () => {
    const t = setup({ eidolon: 1 })
    t.transform()
    expect(t.battle.timeline.modifiers.get('ph', ids.e1Cd)!.turnsLeft).toBe(3)
    expect(conditionals(t).e1Buffs).toBe(true)
    expect(conditionals(setup()).e1Buffs).toBe(false)
  })

  it('cannot Ultimate in a unit\'s turn before that unit acted, can after', () => {
    const t = setup({ policy: [{ unit: 'ph', use: 'ultimate', when: [] }, { unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }, { unit: 'ph', use: 'basic', when: [] }] })
    t.fill()
    const ult = t.battle.member('ph').instance.actions.ultimate!
    const seen: boolean[] = []
    t.battle.timeline.bus.on('turnStart', () => seen.push(ult.canUse()))
    const ran: boolean[] = []
    for (const enemy of ['enemy1', 'enemy2', 'enemy3']) t.battle.timeline.suspend(enemy)
    t.battle.timeline.step((turn) => {
      ran.push(ult.canUse())
      // An Ultimate in the turn is not the turn's action.
      t.use('a', 'ultimate')
      ran.push(ult.canUse())
      t.use(turn.unit, 'basic')
      ran.push(ult.canUse())
    })
    expect(ran).toEqual([false, false, true])
  })
})

describe('Khaslana\'s turns', () => {
  it('are 7 extra turns and the final hit, at 1/7 of a gauge of 60% base SPD (66% at E1)', () => {
    for (const [eidolon, ratio] of [[0, 0.6], [1, 0.66]] as const) {
      const t = setup({ eidolon, baseSpd: 100 })
      t.transform()
      const at: number[] = []
      t.battle.timeline.bus.on('turnStart', (turn) => {
        if (turn.unit === khaslanaId('ph')) at.push(t.battle.timeline.now)
      })
      t.turns(() => !t.q('transformed'))
      expect(at).toHaveLength(8)
      expect(at[0]).toBeCloseTo(0, 9)
      const step = 10_000 / 7 / (100 * ratio)
      at.forEach((v, i) => expect(v).toBeCloseTo(i * step, 6))
      const mine = t.actions.filter((a) => a.actor === 'ph' && a.action === 'basic')
      expect(mine).toHaveLength(7)
      expect(t.actions.filter((a) => a.action === 'final_hit')).toHaveLength(1)
    }
  })

  it('he takes no turn of his own, and teammates take none', () => {
    const t = setup()
    t.transform()
    const units: { unit: string, extra: boolean }[] = []
    t.battle.timeline.bus.on('turnStart', (turn) => units.push({ unit: turn.unit, extra: turn.extra === true }))
    t.turns(() => !t.q('transformed'))
    expect(units.filter((u) => u.unit === 'a' || u.unit === 'b')).toEqual([])
    expect(units.filter((u) => u.unit === 'ph' && !u.extra)).toEqual([])
  })

  it('Bloodthorn Ferry: +2 Scourge, 250% + 2 x 75% (275% + 2 x 82.5% at E3), no SP, heals 20%', () => {
    for (const [eidolon, sum] of [[0, 4], [3, 4.4]] as const) {
      const t = setup({ eidolon })
      t.transform()
      t.dealt.length = 0
      const sp = t.battle.skillPoints
      t.battle.party.consumeHp('ph', 5000)
      const hp = t.battle.party.get('ph').hp
      t.use('ph', 'basic')
      expect(t.total('BASIC')).toBeCloseTo(1000 * sum, 9)
      expect(t.q('scourge')).toBe(6)
      expect(t.battle.skillPoints).toBe(sp)
      expect(t.battle.party.get('ph').hp).toBeCloseTo(hp + 0.2 * KHASLANA_HP, 9)
    }
  })

  it('a Stardeath with no Scourge left (a copy of one that used the last) does nothing', () => {
    const t = setup()
    t.transform()
    t.use('ph', 'skill')
    expect(t.q('scourge')).toBe(0)
    t.dealt.length = 0
    const actions = t.actions.length
    t.use('ph', 'skill')
    expect(t.q('scourge')).toBe(0)
    expect(t.dealt).toEqual([])
    expect(t.actions).toHaveLength(actions)
  })

  it('Scourge stops at 7', () => {
    const t = setup()
    t.transform()
    t.use('ph', 'basic')
    t.use('ph', 'basic')
    expect(t.q('scourge')).toBe(7)
  })

  it('Stardeath consumes up to 4: 16 hits of 45% and 450% split at 4; 4 per point below', () => {
    const t = setup()
    t.transform()
    t.dealt.length = 0
    t.use('ph', 'skill')
    expect(t.q('scourge')).toBe(0)
    expect(t.total('SKILL')).toBeCloseTo(1000 * (16 * 0.45 + 4.5), 6)
    expect(t.battle.member('ph').instance.actions.skill!.canUse()).toBe(false)
    const low = setup({ enemies: 1 })
    low.transform()
    low.use('ph', 'skill')
    low.use('ph', 'calamity')
    low.dealt.length = 0
    low.use('ph', 'skill')
    expect(low.total('SKILL')).toBeCloseTo(1000 * 4 * 0.45, 6)
  })

  it('Stardeath at E5: 16 x 49.5% + 495%', () => {
    const t = setup({ eidolon: 5 })
    t.transform()
    t.dealt.length = 0
    t.use('ph', 'skill')
    expect(t.total('SKILL')).toBeCloseTo(1000 * (16 * 0.495 + 4.95), 6)
  })

  it('E2: consuming 4 gives one more extra turn, consuming less does not; E0 gives none', () => {
    for (const [eidolon, expected] of [[0, 0], [2, 1]] as const) {
      const t = setup({ eidolon })
      t.transform()
      t.use('ph', 'skill')
      expect(t.battle.timeline.pendingExtraTurns().filter((u) => u === 'ph')).toHaveLength(expected)
    }
    const t = setup({ eidolon: 2, enemies: 1 })
    t.transform()
    t.use('ph', 'skill')
    t.battle.timeline.cancelExtraTurns('ph')
    t.use('ph', 'calamity')
    t.use('ph', 'skill')
    expect(t.battle.timeline.pendingExtraTurns()).toEqual([])
  })

  it('E6: True DMG of 36% of the Skill\'s damage', () => {
    const t = setup({ eidolon: 6 })
    t.transform()
    t.dealt.length = 0
    t.use('ph', 'skill')
    expect(t.total('E6_TRUE')).toBeCloseTo(0.36 * t.total('SKILL'), 6)
    const zero = setup()
    zero.transform()
    zero.use('ph', 'skill')
    expect(zero.total('E6_TRUE')).toBe(0)
  })
})

describe('Calamity and the Counter', () => {
  const calamity = (eidolon = 0) => {
    const t = setup({ eidolon })
    t.transform()
    t.use('ph', 'skill')
    t.dealt.length = 0
    t.use('ph', 'calamity')
    return t
  }

  it('gains Scourge per enemy, 1 stack (5 at E4), 75% DMG off, and the enemies act at once', () => {
    const t = calamity()
    expect(t.q('scourge')).toBe(3)
    expect(t.q('soulscorch')).toBe(1)
    expect(calamity(4).q('soulscorch')).toBe(5)
    expect(t.battle.party.damageTakenMultiplier('ph')).toBeCloseTo(0.25, 12)
    for (const enemy of ['enemy1', 'enemy2', 'enemy3']) expect(t.battle.timeline.gauge(enemy)).toBe(0)
    expect(t.total('FUA')).toBe(0)
  })

  it('gains a stack per enemy turn and counters after the last: 40% + 4 x 30%, +20% per stack', () => {
    const t = calamity()
    t.enemyTurn('enemy1')
    expect(t.q('soulscorch')).toBe(2)
    t.enemyTurn('enemy1')
    expect(t.q('soulscorch')).toBe(2)
    t.enemyTurn('enemy2')
    t.enemyTurn('enemy3')
    expect(t.q('soulscorch')).toBe(0)
    // 1 + 3 = 4 stacks: x1.8.
    expect(t.total('FUA')).toBeCloseTo(1000 * (3 * 0.4 + 4 * 0.3) * 1.8, 6)
    expect(t.battle.party.damageTakenMultiplier('ph')).toBe(1)
    expect(t.actions.at(-1)!.kind).toBe('followUp')
  })

  it('counters at the next Khaslana turn if an enemy has not acted', () => {
    const t = calamity()
    const summonTurn = () => t.battle.timeline.step((turn) => {
      if (turn.unit === khaslanaId('ph')) (t.battle as unknown as { takeTurn(x: unknown): void }).takeTurn(turn)
    })
    for (const enemy of ['enemy1', 'enemy2', 'enemy3']) t.battle.timeline.suspend(enemy)
    summonTurn()
    expect(t.q('soulscorch')).toBe(0)
    expect(t.total('FUA')).toBeCloseTo(1000 * (3 * 0.4 + 4 * 0.3) * 1.2, 6)
  })
})

describe('Ending the transformation', () => {
  it('final hit 960% split (1056% at E3), then teammates back, +3 Coreflame, ATK stack 2 and +15% SPD for 1 turn', () => {
    for (const [eidolon, mult] of [[0, 9.6], [3, 10.56]] as const) {
      const t = setup({ eidolon })
      t.transform()
      const gauge = t.battle.timeline.gauge('a')
      expect(conditionals(t).atkBuffStacks).toBe(1)
      let core = -1
      t.battle.timeline.bus.on('unitRemoved', ({ unit }) => {
        if (unit === khaslanaId('ph')) core = 0
      })
      t.turns(() => !t.q('transformed'))
      expect(core).toBe(0)
      expect(t.total('ULT')).toBeCloseTo(1000 * mult, 6)
      expect(t.battle.timeline.isSuspended('a')).toBe(false)
      expect(t.battle.party.get('a').targetable).toBe(true)
      expect(t.battle.timeline.gauge('a')).toBe(gauge)
      expect(t.q('atk_stacks')).toBe(2)
      expect(conditionals(t).atkBuffStacks).toBe(2)
      for (const m of ['ph', 'a', 'b']) expect(t.battle.timeline.modifiers.get(m, ids.spd)).toMatchObject({ spdPct: 0.15, turnsLeft: 1 })
      expect(conditionals(t).spdBuff).toBe(true)
      expect(t.battle.member('ph').instance.teammateState(t.battle.member('a'), 'enemy1').characterConditionals).toEqual({ spdBuff: true })
    }
  })

  it('the SPD buff lasts one turn of each ally', () => {
    const t = setup()
    t.transform()
    t.turns(() => !t.q('transformed'))
    t.turns(() => !t.has(ids.spd, 'a'))
    expect(t.has(ids.spd, 'a')).toBe(false)
  })

  it('a killing blow: up at 25% Max HP and the final hit, less 12.5% per turn not started', () => {
    const t = setup()
    t.transform()
    const run = (t.battle as unknown as { takeTurn(x: unknown): void }).takeTurn.bind(t.battle)
    for (const enemy of ['enemy1', 'enemy2', 'enemy3']) t.battle.timeline.suspend(enemy)
    // Two Khaslana turns: summon, extra, summon, extra.
    for (let i = 0; i < 4; i++) t.battle.timeline.step(run)
    expect(t.q('khaslana_turns')).toBe(2)
    t.battle.party.takeDamage('ph', 1_000_000, 'enemy1')
    expect(t.battle.party.get('ph').downed).toBe(false)
    expect(t.battle.party.get('ph').hp).toBeCloseTo(0.25 * KHASLANA_HP, 6)
    t.enemyTurn('enemy1')
    expect(t.q('transformed')).toBe(false)
    expect(t.total('ULT')).toBeCloseTo(1000 * 9.6 * (1 - 6 * 0.125), 6)
  })

  it('leftover Scourge is kept', () => {
    const t = setup()
    t.transform()
    t.turns(() => !t.q('transformed'))
    expect(t.q('scourge')).toBeGreaterThan(0)
  })
})

describe('Technique and durations', () => {
  it('Technique: +2 Scourge, +1 SP, 25 energy to allies', () => {
    const t = setup({ techniques: true })
    expect(t.q('scourge')).toBe(2)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.party.get('a').energy).toBe(25)
    expect(setup().q('scourge')).toBe(0)
  })

  it('talent CRIT DMG counts down at the end of his turns, extra turns too', () => {
    const t = setup()
    t.use('a', 'buff')
    t.battle.timeline.grantExtraTurn('ph')
    t.battle.timeline.step(() => {})
    expect(t.battle.timeline.modifiers.get('ph', ids.talentCd)!.turnsLeft).toBe(2)
  })

  it('a block of the E0 numbers', () => {
    expect(phainonScalings(0)).toMatchObject({ skill: 3, final: 9.6, talentCd: 0.3, atk: 0.8, hp: 2.7 })
    expect(phainonScalings(5)).toMatchObject({ skill: 3.3, talentCd: 0.33, atk: 0.88, hp: 2.97 })
  })
})

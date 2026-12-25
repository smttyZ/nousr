import { describe, expect, it } from 'vitest'
import { Battle, CYRENE_KERNEL_ID } from '../battle/battle'
import type { HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { Evernight, eveyId, SKILL_CD_MODIFIER, SPD_MODIFIER, TALENT_CD_MODIFIER, TRACE_CD_MODIFIER } from './evernight'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const EV_HP = 10_000
const CD = 2
const EVEY = eveyId('ev')

/** Every hit is 1,000 per 100%. Evernight: 10,000 HP, 200% CRIT DMG, Break Efficiency 20%. */
const kernel: DamageKernel = {
  actionDamage() {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult(
      { BASIC: hit, ULT: hit, MEMO_SKILL: hit },
      { ATK: 0, DEF: 0, HP: EV_HP, SPD: 99, CR: 0, CD, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0, breakEfficiency: 0.2 },
    )
  },
}

const idleKit = (characterId: string, path: Kit['path']): Kit => ({
  characterId,
  path,
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

interface Options {
  eidolon?: number
  techniques?: boolean
  enemies?: number
  cyrene?: boolean
  cyreneEidolon?: number
  remembrance?: number
  levels?: LevelView
  attacks?: typeof profile.attacks
}

function setup(options: Options = {}) {
  const e = options.eidolon ?? 0
  const member = (key: string, kit: Kit, eidolon: number, baseSpd: number, characterId = kit.characterId): MemberSetup => ({
    key,
    kit,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: EV_HP, def: 1000, baseSpd },
    kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  })
  const members = [member('ev', Evernight, e, 99), member('a', idleKit('a', 'Hunt'), 0, 1)]
  for (let i = 1; i < (options.remembrance ?? 1); i++) members.push(member(`r${i}`, idleKit(`r${i}`, 'Remembrance'), 0, 1))
  if (options.cyrene) members.push(member('cy', idleKit(CYRENE_KERNEL_ID, 'Harmony'), options.cyreneEidolon ?? 0, 1))
  if (options.levels) members[0]!.levels = options.levels
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile: options.attacks ? { ...profile, attacks: options.attacks } : profile,
    enemyCount: options.enemies ?? 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  const attacks: HitPart[][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  battle.timeline.bus.on('attackResolved', (a) => attacks.push([...a.parts]))
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })
  const ev = battle.member('ev').instance
  return {
    battle,
    ev,
    dealt,
    actions,
    attacks,
    q: (name: string) => ev.quantities![name]!(),
    use: (name: 'basic' | 'skill' | 'ultimate') => ev.actions[name]!.use(),
    /** Runs Evey's turn without moving the clock. */
    evey: () => (battle as unknown as { memospriteMap: Map<string, { takeTurn(t: TurnInfo): void }> }).memospriteMap.get(EVEY)!.takeTurn({} as TurnInfo),
    state: () => ev.attackerState(battle.primary),
    cond: () => ev.attackerState(battle.primary).characterConditionals!,
    injected: (stat: string) =>
      (ev.attackerState(battle.primary).injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((n, b) => n + b.value, 0),
  }
}
type Setup = ReturnType<typeof setup>

const total = (t: Setup) => t.dealt.reduce((n, d) => n + d.damage, 0)
const hp = (t: Setup, id: string) => t.battle.party.get(id).hp
const energy = (t: Setup) => t.battle.party.get('ev').energy
const has = (t: Setup, unit: string, id: string) => t.battle.timeline.modifiers.has(unit, id)
/** Raises Memoria by 2 per HP loss of hers. */
const pump = (t: Setup, losses: number) => {
  for (let i = 0; i < losses; i++) t.battle.party.consumeHp('ev', 1, 'ev')
}
const fill = (t: Setup) => t.battle.party.setEnergy('ev', 240)
/** Steps the clock until `unit` has had a turn, doing `during` in it; other units' turns do nothing. */
function turnOf(t: Setup, unit: string, during: () => void = () => {}) {
  for (let i = 0; i < 50; i++) {
    let done = false
    t.battle.timeline.step((turn) => {
      if (turn.unit !== unit) return
      done = true
      during()
    })
    if (done) return
  }
  throw new Error(`no turn for ${unit}`)
}

describe('battle start', () => {
  it('summons Evey at once with half her Max HP, gives 70 energy and 1 Memoria', () => {
    const t = setup()
    expect(t.q('evey')).toBe(true)
    expect(t.battle.party.get(EVEY).maxHp).toBe(EV_HP / 2)
    expect(t.battle.timeline.spd(EVEY)).toBe(160)
    expect(t.battle.timeline.gauge(EVEY)).toBe(0)
    expect(energy(t)).toBe(70)
    expect(t.q('memoria')).toBe(1)
    expect(has(t, 'ev', SKILL_CD_MODIFIER)).toBe(false)
  })

  it('the technique gives the Skill buff and 1 Memoria', () => {
    const t = setup({ techniques: true })
    expect(has(t, 'ev', SKILL_CD_MODIFIER)).toBe(true)
    expect(t.q('memoria')).toBe(2)
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic ATK: 50% (55% at E3), +1 Skill Point, 5% HP for Trace B1, energy and Memoria', () => {
    for (const [eidolon, mult] of [[0, 0.5], [3, 0.55]] as const) {
      const t = setup({ eidolon })
      const before = { sp: t.battle.skillPoints, energy: energy(t), memoria: t.q('memoria') as number }
      t.use('basic')
      expect(total(t)).toBeCloseTo(1000 * mult, 9)
      expect(t.battle.skillPoints).toBe(before.sp + 1)
      expect(hp(t, 'ev')).toBeCloseTo(0.95 * EV_HP, 9)
      expect(energy(t)).toBe(before.energy + 25)
      // Talent from the B1 cost (2, E2 +2) and Trace B2 (1, E2 +2).
      expect((t.q('memoria') as number) - before.memoria).toBe(eidolon >= 2 ? 7 : 3)
    }
  })

  it('Skill: no Skill Point, 10% of current HP after B1, 2 Memoria, Evey healed by half her Max HP', () => {
    const t = setup()
    t.battle.party.consumeHp(EVEY, 4000, 'ev')
    const before = { sp: t.battle.skillPoints, energy: energy(t), memoria: t.q('memoria') as number }
    t.use('skill')
    expect(t.battle.skillPoints).toBe(before.sp)
    expect(hp(t, 'ev')).toBeCloseTo(0.95 * 0.9 * EV_HP, 9)
    expect(hp(t, EVEY)).toBeCloseTo(1000 + 2500, 9)
    expect(energy(t)).toBe(before.energy + 35)
    // Two HP losses (2 + 2), Trace B2 (1) and the Skill (2).
    expect((t.q('memoria') as number) - before.memoria).toBe(7)
    expect(has(t, 'ev', SKILL_CD_MODIFIER)).toBe(true)
  })

  it('Skill summons Evey when she is gone, and she acts at once', () => {
    const t = setup()
    t.battle.removeMemosprite(EVEY, 'removed')
    expect(t.q('evey')).toBe(false)
    t.use('skill')
    expect(t.q('evey')).toBe(true)
    expect(t.battle.timeline.gauge(EVEY)).toBe(0)
  })

  it('in Darkest Riddle the Skill gives 12 more Memoria, E2 adding 2 to each of its two gains', () => {
    for (const [eidolon, gained] of [[0, 2 + 2 + 1 + 2 + 12], [2, 4 + 3 + 4 + 4 + 14]] as const) {
      const t = setup({ eidolon })
      fill(t)
      t.use('ultimate')
      const before = t.q('memoria') as number
      t.use('skill')
      expect((t.q('memoria') as number) - before).toBe(gained)
    }
  })
})

describe('Ultimate and Darkest Riddle', () => {
  it('costs 240, gives back 5 (and 5 from B2), hits all enemies for 200% (220%) of Evey\'s HP and starts the state', () => {
    for (const [eidolon, mult, charge] of [[0, 2, 2], [2, 2, 4], [5, 2.2, 4]] as const) {
      const t = setup({ eidolon })
      expect(t.ev.actions.ultimate!.canUse()).toBe(false)
      fill(t)
      t.use('ultimate')
      expect(energy(t)).toBe(10)
      expect(total(t)).toBeCloseTo(3 * 1000 * mult, 9)
      expect(t.q('charge')).toBe(charge)
      expect(t.cond().enhancedState).toBe(true)
      expect(t.battle.member('ev').instance.teammateState(t.battle.member('a'), t.battle.primary).characterConditionals!.enhancedState).toBe(true)
    }
  })

  it('summons Evey if she is gone', () => {
    const t = setup()
    t.battle.removeMemosprite(EVEY, 'removed')
    fill(t)
    t.use('ultimate')
    expect(t.q('evey')).toBe(true)
  })

  it('ends at the start of her turn, not before, once no Charge is left', () => {
    const t = setup()
    fill(t)
    t.use('ultimate')
    for (let i = 0; i < 2; i++) {
      pump(t, 9)
      t.evey()
      if (i === 0) t.use('skill')
      expect(t.q('charge')).toBe(1 - i)
    }
    expect(t.q('darkest_riddle')).toBe(true)
    turnOf(t, 'ev')
    expect(t.q('darkest_riddle')).toBe(false)
  })

  it('stays through her turn while Charge is left', () => {
    const t = setup()
    fill(t)
    t.use('ultimate')
    turnOf(t, 'ev')
    expect(t.q('darkest_riddle')).toBe(true)
  })
})

describe('Evey', () => {
  it('Memosprite Skill: 50% plus 10% per 4 Memoria (counting B2), then 1 Memoria and 20 energy', () => {
    for (const [eidolon, base, per] of [[0, 0.5, 0.1], [5, 0.55, 0.11]] as const) {
      const t = setup({ eidolon })
      pump(t, 1)
      const memoria = t.q('memoria') as number
      const e = energy(t)
      t.evey()
      // Her own B1 cost (Talent) and B2 come before the hit.
      const atHit = memoria + (eidolon >= 2 ? 7 : 3)
      expect(total(t)).toBeCloseTo(1000 * (base + Math.floor(atHit / 4) * per), 9)
      expect(t.q('memoria')).toBe(atHit + (eidolon >= 2 ? 3 : 1))
      expect(energy(t)).toBe(e + 25)
      expect(hp(t, EVEY)).toBeCloseTo(0.95 * EV_HP / 2, 9)
    }
  })

  it('Dew at 16: 12% per Memoria to the primary target and 6% to the others, then she leaves', () => {
    const t = setup()
    pump(t, 7)
    expect(t.q('memoria')).toBe(15)
    const sp = t.battle.skillPoints
    const e = energy(t)
    pump(t, 1)
    t.evey()
    // 17 plus her B1 loss (2) and B2 (1).
    const consumed = 20
    expect(total(t)).toBeCloseTo(1000 * consumed * (0.12 + 2 * 0.06), 9)
    expect(t.attacks.at(-1)!.map((p) => [p.shape === 'single' && p.target === t.battle.primary, p.toughness! / 1])).toEqual([
      [false, 60], [true, 90], [false, 60],
    ])
    expect(t.q('evey')).toBe(false)
    expect(t.battle.party.has(EVEY)).toBe(false)
    expect(t.battle.skillPoints).toBe(sp + 1)
    expect(energy(t)).toBe(e + 15)
    // Evey's HP loss after the consumption.
    expect(t.q('memoria')).toBe(2)
    expect(t.battle.timeline.modifiers.get('ev', SPD_MODIFIER)!.spdPct).toBeCloseTo(0.1 + 0.01 * consumed, 9)
  })

  it('Dew at E5 asks 13.2% / 6.6%', () => {
    const t = setup({ eidolon: 5, enemies: 2 })
    pump(t, 4)
    t.evey()
    const consumed = t.dealt[0]!.damage / 1000 / (t.dealt[0]!.damage > t.dealt[1]!.damage ? 0.132 : 0.066)
    expect(Math.max(...t.dealt.map((d) => d.damage)) / Math.min(...t.dealt.map((d) => d.damage))).toBeCloseTo(2, 9)
    expect(consumed).toBeCloseTo(Math.round(consumed), 6)
  })

  it('the SPD Boost counts at most 40 Memoria, lasts to the start of her next turn, and does not stack', () => {
    const t = setup()
    pump(t, 30)
    t.evey()
    expect(t.battle.timeline.modifiers.get('ev', SPD_MODIFIER)!.spdPct).toBeCloseTo(0.5, 9)
    t.use('skill')
    t.battle.removeMemosprite(EVEY, 'hp')
    expect(t.battle.timeline.modifiers.get('ev', SPD_MODIFIER)!.spdPct).toBeCloseTo(0.1, 9)
    expect(t.battle.timeline.spd('ev')).toBeCloseTo(99 * 1.1, 9)
    turnOf(t, 'ev', () => expect(has(t, 'ev', SPD_MODIFIER)).toBe(false))
  })

  it('acts at once when Memoria reaches 16, and only again after a Dew', () => {
    const t = setup()
    turnOf(t, EVEY)
    expect(t.battle.timeline.gauge(EVEY)).toBeGreaterThan(0)
    pump(t, 7)
    expect(t.battle.timeline.gauge(EVEY)).toBeGreaterThan(0)
    pump(t, 1)
    expect(t.battle.timeline.gauge(EVEY)).toBe(0)
    turnOf(t, EVEY)
    pump(t, 1)
    expect(t.battle.timeline.gauge(EVEY)).toBeGreaterThan(0)
    t.evey()
    t.use('skill')
    turnOf(t, EVEY)
    pump(t, 8)
    expect(t.battle.timeline.gauge(EVEY)).toBe(0)
  })

  it('E6: after Dew she gains 30% of the Memoria consumed, unrounded', () => {
    const t = setup({ eidolon: 6 })
    pump(t, 4)
    const memoria = t.q('memoria') as number
    t.evey()
    // E2: B1 loss +4, B2 +3 before the hit; then 30% (+2) and the loss of Evey's HP (+4).
    expect(t.q('memoria')).toBeCloseTo(0.3 * (memoria + 7) + 2 + 4, 9)
  })
})

describe('timed buffs', () => {
  it('Skill: counted down at the start of her turns, 2 in all', () => {
    const t = setup()
    turnOf(t, 'ev', () => t.use('skill'))
    turnOf(t, 'ev', () => expect(has(t, 'ev', SKILL_CD_MODIFIER)).toBe(true))
    expect(has(t, 'ev', SKILL_CD_MODIFIER)).toBe(true)
    turnOf(t, 'ev', () => expect(has(t, 'ev', SKILL_CD_MODIFIER)).toBe(false))
  })

  it.each([TALENT_CD_MODIFIER, TRACE_CD_MODIFIER])('%s: counted at the end of her turns, not the one it came in', (id) => {
    const t = setup()
    turnOf(t, 'ev', () => t.use('basic'))
    expect(t.battle.timeline.modifiers.get('ev', id)!.turnsLeft).toBe(2)
    turnOf(t, 'ev', () => expect(has(t, 'ev', id)).toBe(true))
    turnOf(t, 'ev', () => expect(has(t, 'ev', id)).toBe(true))
    expect(has(t, 'ev', id)).toBe(false)
  })

  it('Evey holds her own copy, counted on her own turns, and her attacks read it', () => {
    // Trace B1 locked: no HP cost as she attacks, so nothing renews the buffs just before the hit.
    const table = loadLevelTable('1413', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [false, true, true]
    const t = setup({ levels: new LevelView(table, levels, 0) })
    pump(t, 1)
    expect(has(t, EVEY, TALENT_CD_MODIFIER)).toBe(true)
    t.battle.timeline.modifiers.remove('ev', TALENT_CD_MODIFIER)
    expect(t.cond().talentMemoCdBuff).toBe(false)
    const seen: boolean[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.cond().talentMemoCdBuff as boolean))
    t.evey()
    expect(seen).toEqual([true])
    turnOf(t, EVEY)
    turnOf(t, EVEY)
    expect(has(t, EVEY, TALENT_CD_MODIFIER)).toBe(false)
  })
})

describe('enemy hits', () => {
  const attack = profile.attacks.find((a) => a.target !== 'bounce')!
  const hit = (t: Setup, unit: string, hits: number) =>
    t.battle.timeline.bus.emit('allyHit', { unit, enemy: t.battle.primary, attack: attack.id, hits, damage: 1 })

  it('give 2 Memoria weighted by the chance of being hit, at most once per attack, and the CRIT DMG buff', () => {
    const t = setup()
    hit(t, 'ev', 0.25)
    expect(t.q('memoria')).toBeCloseTo(1.5, 9)
    expect(has(t, 'ev', TALENT_CD_MODIFIER)).toBe(true)
    hit(t, EVEY, 3)
    expect(t.q('memoria')).toBeCloseTo(3.5, 9)
  })

  it('of a bounce count as the chance of being hit at least once', () => {
    const t = setup({ attacks: [...profile.attacks, { id: 'bounce', name: 'Bounce', target: 'bounce', hits: 4, multiplier: 1, energy: 0 } as never] })
    // 2 expected hits of 4: 1 - 0.5^4.
    t.battle.timeline.bus.emit('allyHit', { unit: 'ev', enemy: t.battle.primary, attack: 'bounce', hits: 2, damage: 1 })
    expect(t.q('memoria')).toBeCloseTo(1 + 2 * (1 - 0.5 ** 4), 9)
  })

  it('do nothing for an ally\'s hit or a chance of 0', () => {
    const t = setup()
    hit(t, 'a', 1)
    hit(t, 'ev', 0)
    expect(t.q('memoria')).toBe(1)
    expect(has(t, 'ev', TALENT_CD_MODIFIER)).toBe(false)
  })
})

describe('buffs the kit corrects', () => {
  const memoCd = (t: Setup) =>
    (t.state().injectedBuffs ?? []).filter((b) => b.stat === 'CRIT_DMG' && b.damageType === 'MEMO').reduce((n, b) => n + b.value, 0)

  it('Trace B3 is taken back while the Skill buff is down, by the number of Remembrance characters', () => {
    for (const [n, value] of [[1, 0.05], [2, 0.15], [3, 0.5]] as const) {
      const t = setup({ remembrance: n })
      expect(memoCd(t)).toBeCloseTo(-value, 9)
      t.use('skill')
      expect(memoCd(t)).toBeCloseTo(0, 9)
      const team = t.ev.teammateState(t.battle.member('a'), t.battle.primary)
      expect(team.injectedBuffs).toEqual([])
    }
  })

  it('Trace B1\'s 15% is taken back while its buff is down', () => {
    const t = setup()
    const b1 = () => (t.state().injectedBuffs ?? []).filter((b) => b.label === 'Dark the Night not active').reduce((n, b) => n + b.value, 0)
    expect(b1()).toBeCloseTo(-0.15, 9)
    t.use('basic')
    expect(b1()).toBe(0)
  })

  it('the switches follow the state', () => {
    const t = setup({ eidolon: 6 })
    expect(t.cond()).toMatchObject({
      memoTalentDmgBuff: true, traceCritBuffs: true, skillMemoCdBuff: false, enhancedState: false,
      e1FinalDmg: true, e2CdBuff: true, e4Buffs: true, e6ResPen: true, cyreneSpecialEffect: false,
    })
    t.battle.removeMemosprite(EVEY, 'removed')
    expect(t.cond().memoTalentDmgBuff).toBe(false)
    expect(setup().cond()).toMatchObject({ e1FinalDmg: false, e2CdBuff: false, e4Buffs: false, e6ResPen: false })
  })

  it('teammates get her CRIT DMG for the conversion', () => {
    const t = setup({ techniques: true })
    const team = t.ev.teammateState(t.battle.member('a'), t.battle.primary).characterConditionals!
    expect(team).toMatchObject({ skillMemoCdBuff: true, evernightCombatCD: CD })
  })

  it('E4 raises Evey\'s toughness damage by 50 points of Break Efficiency over Evernight\'s 20%', () => {
    for (const [eidolon, toughness] of [[0, 90], [4, 90 * 1.7 / 1.2]] as const) {
      const t = setup({ eidolon })
      fill(t)
      t.use('ultimate')
      expect(t.attacks.at(-1)![0]!.toughness).toBeCloseTo(toughness, 9)
      t.use('basic')
      expect(t.attacks.at(-1)![0]!.toughness).toBe(30)
    }
  })
})

describe('Cyrene\'s Ode to Time', () => {
  const ode = (t: Setup) => (t.state().injectedBuffs ?? []).filter((b) => b.label === 'Ode to Time not used').reduce((n, b) => n + b.value, 0)

  it('takes back the share Fribbels adds while Cyrene has not used it', () => {
    for (const [eidolon, rate] of [[0, 0.12], [3, 0.132]] as const) {
      const t = setup({ cyrene: true, cyreneEidolon: eidolon, techniques: true })
      expect(ode(t)).toBeCloseTo(-rate * CD, 9)
      t.battle.setCyreneEffect('ev', true, 'cy')
      expect(ode(t)).toBe(0)
    }
    expect(ode(setup({ techniques: true }))).toBe(0)
  })

  it('gives 1 more Memoria after the Skill and the Ultimate', () => {
    const t = setup({ cyrene: true })
    t.battle.setCyreneEffect('ev', true, 'cy')
    let before = t.q('memoria') as number
    t.use('skill')
    expect((t.q('memoria') as number) - before).toBe(8)
    fill(t)
    before = t.q('memoria') as number
    t.use('ultimate')
    // B1 loss (2), B2 (1), Ode (1).
    expect((t.q('memoria') as number) - before).toBe(4)
  })

  it('switches the DMG bonus on for Dew only', () => {
    const t = setup({ cyrene: true })
    t.battle.setCyreneEffect('ev', true, 'cy')
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push([t.cond().cyreneSpecialEffect, t.cond().memoriaStacks]))
    t.evey()
    expect(seen.at(-1)).toEqual([false, 4])
    pump(t, 6)
    seen.length = 0
    t.evey()
    expect(seen.at(-1)).toEqual([true, 16])
  })
})

describe('Trace B2 and the team', () => {
  it('a teammate\'s memosprite ability gives 1 Memoria and 5 energy; a character\'s action and a trigger do not', () => {
    const t = setup()
    t.battle.addMemosprite({ id: 'a.pet', owner: 'a', name: 'pet', maxHp: 1, baseAggro: 1, takeTurn: () => {} })
    const before = { m: t.q('memoria') as number, e: energy(t) }
    t.battle.performAction('a', 'basic', 'basic', () => {})
    t.battle.performAction('a.pet', 'x', 'trigger', () => {})
    expect(t.q('memoria')).toBe(before.m)
    // Before the ability does anything, and also when the memosprite leaves during it.
    let during: unknown
    let owner: string | undefined
    t.battle.timeline.bus.on('actionUsed', (a) => (owner = a.owner))
    t.battle.performAction('a.pet', 'x', 'skill', () => {
      during = t.q('memoria')
      t.battle.removeMemosprite('a.pet', 'removed')
    })
    expect(during).toBe(before.m + 1)
    expect(owner).toBe('a')
    expect(t.q('memoria')).toBe(before.m + 1)
    expect(energy(t)).toBe(before.e + 5)
  })
})

describe('levels and traces', () => {
  const table = loadLevelTable('1413', 0)!
  const view = (change: (l: ReturnType<typeof maxLevels>) => void) => {
    const levels = maxLevels(table, 0)
    change(levels)
    return new LevelView(table, levels, 0)
  }

  it('asks the level\'s multiple and injects the difference for buffs', () => {
    const t = setup({ levels: view((l) => { l.abilities = { basic: 1, skill: 1, ult: 1, talent: 1, memo_skill: 1, memo_talent: 1 } }) })
    t.use('basic')
    expect(total(t)).toBeCloseTo(250, 9)
    expect(t.injected('DMG_PERCENT')).toBeCloseTo(0.25 - 0.5, 9)
    expect((t.state().injectedBuffs ?? []).find((b) => b.label === 'Talent (level)')!.value).toBeCloseTo(0.3 - 0.6, 9)
    fill(t)
    t.use('ultimate')
    expect(t.injected('DMG_PERCENT')).toBeCloseTo((0.3 - 0.6) + (0.25 - 0.5), 9)
    expect(t.injected('VULNERABILITY')).toBeCloseTo(0.15 - 0.3, 9)
    t.use('skill')
    expect((t.state().injectedBuffs ?? []).find((b) => b.label === 'Evernight Skill (level)')!.value).toBeCloseTo((0.12 - 0.24) * CD, 9)
  })

  it('a locked major trace switches its part off', () => {
    const t = setup({ levels: view((l) => { l.majorTraces = [false, false, false] }), techniques: true })
    expect(energy(t)).toBe(0)
    expect(t.q('memoria')).toBe(1)
    t.use('basic')
    expect(hp(t, 'ev')).toBe(EV_HP)
    expect(t.cond().traceCritBuffs).toBe(false)
    const injected = t.state().injectedBuffs ?? []
    expect(injected.find((b) => b.label === 'Kindle the Morn not active')!.value).toBeCloseTo(-0.05, 9)
    expect(injected.find((b) => b.label === 'Dark the Night not active')).toBeUndefined()
  })
})

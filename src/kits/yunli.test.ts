import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { loadLevelTable, LevelView, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { Yunli, yunliScalings, yunliTauntId } from './yunli'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ATK = 1000

/** Per 100% of a multiple: 1,000 damage. */
function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, FUA: hit, ULT: hit, BREAK: [{ damage: 0, scaling: 0 }] }, { ATK, DEF: 0, HP: 4000, SPD: 100, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 })
    },
  }
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function setup(options: { eidolon?: number, enemies?: number, techniques?: boolean, allies?: number, levels?: LevelView } = {}) {
  const e = options.eidolon ?? 0
  const requests: DamageRequest[] = []
  const yu: MemberSetup = {
    key: 'yu',
    kit: Yunli,
    eidolon: e,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1221', lightConeId: 'x', eidolon: e, superimposition: 1 }, build: noBuild },
    ...(options.levels && { levels: options.levels }),
  }
  const ally = (key: string): MemberSetup => ({
    key,
    kit: Ally,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1e9, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: 'ally', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  })
  const members = [yu, ...['a', 'b'].slice(0, options.allies ?? 2).map(ally)]
  const battle = new Battle({
    members,
    policy: [],
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: options.techniques ?? false },
    kernel: makeKernel(requests),
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })
  const inst = battle.member('yu').instance
  const q = (name: string) => inst.quantities![name]!()
  const use = (action: string) => inst.actions[action]!.use()
  const total = () => dealt.reduce((sum, d) => sum + d.damage, 0)
  const energy = () => battle.party.get('yu').energy
  /** Yunli is hit with chance `hits` by a single-target attack. */
  const hit = (hits = 1, enemy = 'enemy1') => battle.timeline.bus.emit('allyHit', { unit: 'yu', enemy, attack: 'strike', hits, damage: 0 })
  const turnEnd = (unit = 'enemy1', serial = 100) => battle.timeline.bus.emit('turnEnd', { unit, serial, index: 1, at: 0, cycle: 1 })
  const enemyTurn = (enemy = 'enemy1') => battle.enemies.takeTurn({ unit: enemy, serial: 100, index: 1, at: 0, cycle: 1 })
  const ult = () => {
    battle.party.setEnergy('yu', 240)
    use('ultimate')
  }
  const state = () => battle.member('yu').instance.attackerState('enemy1')
  const atkBuff = () => state().injectedBuffs!.find((b) => b.stat === 'ATK_PERCENT')?.value ?? 0
  return { battle, requests, dealt, actions, q, use, total, energy, hit, turnEnd, enemyTurn, ult, state, atkBuff }
}

describe('Basic ATK and Skill', () => {
  it('Basic: 100%, +20 energy, +1 SP', () => {
    const t = setup()
    t.use('basic')
    expect(t.total()).toBeCloseTo(1000, 6)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
  })

  it('Skill: heals 30% ATK + 200, 120% / 60% blast, -1 SP, +30 energy', () => {
    const t = setup({ enemies: 3 })
    t.battle.party.consumeHp('yu', 10_000)
    const before = t.battle.party.get('yu').hp
    t.use('skill')
    expect(t.battle.party.get('yu').hp - before).toBeCloseTo(0.3 * ATK + 200, 6)
    // The primary is the middle enemy: two neighbours.
    expect(t.total()).toBeCloseTo(1200 + 2 * 600, 6)
    expect(t.energy()).toBe(30)
    expect(t.battle.skillPoints).toBe(2)
  })

  it('E5 Skill and E3 Basic use the higher levels', () => {
    const t = setup({ eidolon: 5 })
    t.use('basic')
    t.use('skill')
    expect(t.total()).toBeCloseTo(1100 + 1320, 6)
  })
})

describe('talent Counter', () => {
  it('deals 120% / 60%, +15 and +10 energy', () => {
    const t = setup({ enemies: 3 })
    t.hit(1, 'enemy2')
    expect(t.total()).toBeCloseTo(1200 + 2 * 600, 6)
    expect(t.energy()).toBeCloseTo(25, 9)
    expect(t.actions.map((a) => [a.action, a.kind])).toEqual([['counter', 'followUp']])
    expect(t.requests.at(-1)!.attacker.characterConditionals!.blockActive).toBe(false)
  })

  it('is priced at the chance she was hit', () => {
    const t = setup()
    t.hit(0.25)
    expect(t.total()).toBeCloseTo(0.25 * 1200, 6)
    expect(t.energy()).toBeCloseTo(0.25 * 25, 9)
    expect(t.actions[0]!.hitChance.enemy1).toBeCloseTo(0.25, 9)
  })

  it('takes toughness at the chance', () => {
    const t = setup()
    t.hit(0.5)
    expect(t.battle.enemies.toughness('enemy1')).toBeCloseTo(480 - 15, 6)
  })

  it('a real enemy attack on the team gives her share', () => {
    const t = setup()
    t.enemyTurn()
    // Aggro 5 against 3 and 3.
    expect(t.total()).toBeCloseTo((5 / 11) * 1200, 6)
  })

  it('no hit, no Counter, and none once downed', () => {
    const t = setup()
    t.battle.timeline.bus.emit('allyHit', { unit: 'a', enemy: 'enemy1', attack: 'strike', hits: 1, damage: 0 })
    t.battle.party.takeDamage('yu', 2e9, 'enemy1')
    t.hit()
    expect(t.total()).toBe(0)
  })

  it('a bounce attack is priced at the chance of at least one hit', () => {
    const t = setup()
    const attacks = t.battle.enemies.profile.attacks
    attacks.push({ id: 'bounce', target: 'bounce', hits: 2, multiplier: 1, energy: 0 } as never)
    t.battle.timeline.bus.emit('allyHit', { unit: 'yu', enemy: 'enemy1', attack: 'bounce', hits: 1, damage: 0 })
    attacks.pop()
    expect(t.total()).toBeCloseTo((1 - 0.5 ** 2) * 1200, 6)
  })
})

describe('True Sunder (B3)', () => {
  it('the Counter has the ATK buff, and her next actions until her turn ends', () => {
    const t = setup()
    const seen: number[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.atkBuff()))
    t.use('basic')
    t.hit()
    t.use('basic')
    t.turnEnd('a', 5)
    t.use('basic')
    t.turnEnd('yu', 6)
    t.use('basic')
    expect(seen).toEqual([0, 0.3, 0.3, 0.3, 0])
  })

  it('a partial Counter has the whole buff; later attacks have it at the chance, combined', () => {
    const t = setup()
    const seen: number[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.atkBuff()))
    t.hit(0.5)
    t.hit(0.5)
    expect(seen).toEqual([0.3, 0.3])
    expect(t.q('true_sunder')).toBeCloseTo(0.75, 9)
    expect(t.atkBuff()).toBeCloseTo(0.225, 9)
  })
})

describe('Ultimate, Parry and Taunt', () => {
  it('needs 120 energy, spends it, +5, Taunts every enemy, and cannot be repeated while Parrying', () => {
    const t = setup({ enemies: 3 })
    t.battle.party.setEnergy('yu', 119)
    expect(t.battle.member('yu').instance.actions.ultimate!.canUse()).toBe(false)
    t.ult()
    expect(t.energy()).toBe(125)
    expect(t.q('parry')).toBe(true)
    expect(t.battle.member('yu').instance.actions.ultimate!.canUse()).toBe(false)
    for (const enemy of t.battle.enemies.ids) expect(t.battle.timeline.modifiers.has(enemy, yunliTauntId('yu'))).toBe(true)
    expect(t.actions[0]!.debuffed).toHaveLength(3)
    expect(t.total()).toBe(0)
  })

  it('Parry takes 20% off the damage she takes, then the Taunt is gone', () => {
    const t = setup()
    t.ult()
    expect(t.battle.party.damageTakenMultiplier('yu')).toBeCloseTo(0.8, 9)
    t.enemyTurn()
    expect(t.battle.party.damageTakenMultiplier('yu')).toBe(1)
    expect(t.battle.timeline.modifiers.has('enemy1', yunliTauntId('yu'))).toBe(false)
    // The forced target went with the Taunt: the next attack is shared again.
    const before = t.total()
    t.enemyTurn()
    expect(t.total() - before).toBeCloseTo((5 / 11) * 1200, 6)
  })

  it('a taunted attack triggers Cull on the attacker: 220% + 6 x 72%, Ultimate and Follow-Up', () => {
    const t = setup()
    t.ult()
    t.enemyTurn()
    expect(t.total()).toBeCloseTo(2200 + 6 * 720, 6)
    expect(t.actions.map((a) => [a.action, a.kind])).toEqual([['ultimate', 'ultimate'], ['intuit_cull', 'followUp']])
    const c = t.requests.at(-1)!.attacker.characterConditionals!
    expect(c.blockActive).toBe(true)
    expect(c.ultCull).toBe(true)
    // +15 from being attacked only: no talent energy for the replaced Counter.
    expect(t.energy()).toBeCloseTo(125 + 10 + 15, 9)
    expect(t.q('parry')).toBe(false)
  })

  it('Cull hits the attacker and its neighbours', () => {
    const t = setup({ enemies: 3 })
    t.ult()
    t.hit(1, 'enemy2')
    expect(t.total()).toBeCloseTo(2200 + 2 * 1100 + 4320, 6)
  })

  it('Cull toughness: 60 on the attacker, 30 beside, 15 per random extra hit, at the chance of the hit', () => {
    const t = setup({ enemies: 3 })
    t.ult()
    t.hit(0.5, 'enemy2')
    // The 6 extra hits go to random enemies: 6 x 15 / 3 = 30 each. All x 0.5.
    expect(t.battle.enemies.toughness('enemy2')).toBeCloseTo(480 - (60 + 30) * 0.5, 6)
    expect(t.battle.enemies.toughness('enemy1')).toBeCloseTo(480 - (30 + 30) * 0.5, 6)
  })

  it('E1: 9 extra hits; E3: the higher Ultimate', () => {
    const e1 = setup({ eidolon: 1 })
    e1.ult()
    e1.hit()
    expect(e1.total()).toBeCloseTo(2200 + 9 * 720, 6)
    const e3 = setup({ eidolon: 3 })
    e3.ult()
    e3.hit()
    expect(e3.total()).toBeCloseTo(2376 + 9 * 777.6, 6)
  })

  it('no attack: Slash at the end of the next turn, not of the turn the Ultimate was used in', () => {
    const t = setup({ enemies: 3 })
    t.ult()
    t.turnEnd('a', 0)
    expect(t.total()).toBe(0)
    t.turnEnd('a', 1)
    // A random main target: 220% + 110% x (1 + 2 + 1) / 3.
    expect(t.total()).toBeCloseTo(2200 + (1100 * 4) / 3, 6)
    expect(t.actions.at(-1)!.action).toBe('intuit_slash')
    expect(t.q('parry')).toBe(false)
    expect(t.actions.at(-1)!.hitChance.enemy1).toBeLessThan(1)
  })

  it('summons and the Aha turn do not end Parry', () => {
    const t = setup()
    t.ult()
    t.battle.addSummon({ id: 'a.summon', owner: 'a', baseSpd: 100, takeTurn: () => {} })
    t.turnEnd('a.summon', 1)
    t.turnEnd('aha', 2)
    expect(t.total()).toBe(0)
  })

  it('B1: the next Slash after a Slash is a Cull, then a Slash again', () => {
    const t = setup()
    const names = () => t.actions.filter((a) => a.action.startsWith('intuit')).map((a) => a.action)
    for (let i = 0; i < 3; i++) {
      t.ult()
      t.turnEnd('a', 100 + i)
    }
    expect(names()).toEqual(['intuit_slash', 'intuit_cull', 'intuit_slash'])
  })

  it('B1: a Cull from being attacked does not use up the armed Cull', () => {
    const t = setup()
    t.ult()
    t.turnEnd('a', 1)
    t.ult()
    t.hit()
    t.ult()
    t.turnEnd('a', 2)
    expect(t.actions.filter((a) => a.action.startsWith('intuit')).map((a) => a.action)).toEqual(['intuit_slash', 'intuit_cull', 'intuit_cull'])
  })

  it('a partial hit splits Parry: Cull for that part, Slash for the rest', () => {
    const t = setup()
    t.ult()
    t.hit(0.25)
    expect(t.total()).toBeCloseTo(0.25 * (2200 + 4320), 6)
    t.turnEnd('a', 1)
    expect(t.total()).toBeCloseTo(0.25 * (2200 + 4320) + 0.75 * 2200, 6)
    expect(t.q('next_slash_is_cull')).toBeCloseTo(0.75, 9)
    expect(t.actions.map((a) => a.action)).toEqual(['ultimate', 'intuit_cull', 'intuit_slash'])
  })

  it('after a split Parry, the rest of a later attack is a talent Counter', () => {
    const t = setup()
    t.ult()
    t.hit(0.25)
    const before = t.total()
    t.hit(1)
    // 0.75 still Parrying -> Cull; 0.25 -> talent Counter.
    expect(t.total() - before).toBeCloseTo(0.75 * (2200 + 4320) + 0.25 * 1200, 6)
  })

  it('CRIT DMG of the Parry is Fribbels\' switch at max level; lower Ultimate levels inject the difference', () => {
    const table = loadLevelTable('1221', 0)!
    const levels = maxLevels(table, 0)
    const t = setup({ levels: new LevelView(table, { ...levels, abilities: { ...levels.abilities, ult: 1 } }, 0) })
    const seen: number[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.state().injectedBuffs!.find((b) => b.stat === 'CRIT_DMG')?.value ?? 0))
    t.ult()
    t.hit()
    expect(seen[0]).toBeCloseTo(0.6 - 1.0, 9)
  })
})

describe('eidolons and Technique', () => {
  it('E6: an enemy turn that does not reach her still Culls', () => {
    const t = setup({ eidolon: 6 })
    t.ult()
    t.battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack: 'strike' })
    t.turnEnd('enemy1', 1)
    expect(t.actions.at(-1)!.action).toBe('intuit_cull')
  })

  it('E6 does nothing when the enemy did not act, or below E6', () => {
    const skipped = setup({ eidolon: 6 })
    skipped.ult()
    skipped.turnEnd('enemy1', 1)
    expect(skipped.actions.at(-1)!.action).toBe('intuit_slash')
    const e5 = setup({ eidolon: 5 })
    e5.ult()
    e5.battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack: 'strike' })
    e5.turnEnd('enemy1', 1)
    expect(e5.actions.at(-1)!.action).toBe('intuit_slash')
  })

  it('an attack before the Ultimate does not count for E6', () => {
    const t = setup({ eidolon: 6 })
    t.battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack: 'strike' })
    t.ult()
    t.turnEnd('enemy1', 1)
    expect(t.actions.at(-1)!.action).toBe('intuit_slash')
  })

  it('Technique: a Cull at battle start with +80% DMG and without the Parry CRIT DMG', () => {
    const t = setup({ techniques: true })
    expect(t.total()).toBeCloseTo(2200 + 4320, 6)
    const buffs = t.requests.find((r) => r.injectedBuffs?.some((b) => b.stat === 'DMG_PERCENT'))!.injectedBuffs!
    expect(buffs.find((b) => b.stat === 'DMG_PERCENT')!.value).toBe(0.8)
    expect(buffs.find((b) => b.stat === 'CRIT_DMG')!.value).toBeCloseTo(-yunliScalings(0).cd, 9)
    expect(t.q('parry')).toBe(false)
  })

  it('no Technique, nothing at battle start', () => {
    expect(setup().total()).toBe(0)
  })
})

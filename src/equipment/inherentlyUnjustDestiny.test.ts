import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { InherentlyUnjustDestiny } from './inherentlyUnjustDestiny'

const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** A wearer with a Follow-Up ATK (hits every enemy), a Basic ATK and an ally shield. */
const Wearer: Kit = {
  characterId: 'w',
  path: 'Preservation',
  element: 'Imaginary',
  maxEnergy: 0,
  create: (battle, self) => {
    const attack = (kind: 'basic' | 'followUp') => () =>
      battle.performAction(self.key, kind, kind, () =>
        battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] }))
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: attack('basic') },
        followup: { kind: 'basic', canUse: () => true, use: attack('followUp') },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}
const Ally: Kit = { ...Wearer, characterId: 'ally', path: 'Hunt' }

function setup() {
  const make = (key: string, kit: Kit, wear: boolean): MemberSetup => ({
    key,
    kit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 100_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: kit.characterId, lightConeId: wear ? '23023' : 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
    ...(wear && { equipment: { lightCone: InherentlyUnjustDestiny, sets: [] } }),
  })
  const battle = new Battle({
    members: [make('w', Wearer, true), make('a', Ally, false)],
    policy: [],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 2,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }) },
  })
  // The module is the only thing that sets light cone conditionals here, so read them through its own instance.
  const module = InherentlyUnjustDestiny.create(battle, battle.member('w'))
  const own = (enemy = 'enemy1') => module.attackerState!(enemy).lightConeConditionals!
  const team = (enemy = 'enemy1') => module.teammateState!(battle.member('a'), enemy).lightConeConditionals!
  const priced: boolean[] = []
  battle.timeline.bus.on('attackResolved', () => priced.push(own().targetVulnerability as boolean))
  let serial = 100
  const endTurn = (unit: string) => battle.timeline.modifiers.tick({ unit, serial: ++serial, index: 1, at: 0, cycle: 1 }, 'turnEnd')
  const act = battle.member('w').instance.actions
  return { battle, own, team, priced, endTurn, act }
}

describe('Inherently Unjust Destiny', () => {
  it('CRIT DMG buff from a shield the wearer gives, for 2 of its turns, counted at the end', () => {
    const t = setup()
    expect(t.own().shieldCdBuff).toBe(false)
    t.battle.party.setShield('a', 's', 100, 'a')
    expect(t.own().shieldCdBuff).toBe(false)
    t.battle.party.setShield('a', 's2', 100, 'w')
    expect(t.own().shieldCdBuff).toBe(true)
    t.endTurn('a')
    t.endTurn('a')
    t.endTurn('w')
    expect(t.own().shieldCdBuff).toBe(true)
    t.endTurn('w')
    expect(t.own().shieldCdBuff).toBe(false)
  })

  it('the Follow-Up ATK itself has the Vulnerability, then both enemies hit carry it for 2 of their turns', () => {
    const t = setup()
    t.act.basic!.use()
    expect([t.priced.at(-1), t.team().targetVulnerability]).toEqual([false, false])
    t.act.followup!.use()
    expect(t.priced.at(-1)).toBe(true)
    expect([t.own('enemy2').targetVulnerability, t.team('enemy2').targetVulnerability]).toEqual([true, true])
    t.endTurn('enemy1')
    expect(t.team().targetVulnerability).toBe(true)
    t.endTurn('enemy1')
    expect(t.team().targetVulnerability).toBe(false)
    // enemy2's clock is its own.
    expect(t.team('enemy2').targetVulnerability).toBe(true)
    // After the Follow-Up, the switch is back to the debuff.
    expect(t.own().targetVulnerability).toBe(false)
  })

  it('an ally\'s Follow-Up ATK puts no debuff', () => {
    const t = setup()
    t.battle.member('a').instance.actions.followup!.use()
    expect(t.team().targetVulnerability).toBe(false)
  })
})

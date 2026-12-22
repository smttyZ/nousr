import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { ENTHRALL_SPD, ENTHRALLMENT, WhyDoesTheOceanSing } from './whyDoesTheOceanSing'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** A Basic ATK on one chosen enemy. */
let aim = 'enemy2'
const Attacker: Kit = {
  characterId: 'attacker',
  path: 'Nihility',
  element: 'Physical',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', target: aim, scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }) }

function setup(superimposition = 1) {
  aim = 'enemy2'
  const member = (key: string, worn: boolean): MemberSetup => ({
    key,
    kit: Attacker,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: 'attacker', lightConeId: '23047', eidolon: 0, superimposition }, build: noBuild },
    ...(worn && { equipment: { lightCone: WhyDoesTheOceanSing, sets: [] } }),
  })
  const battle = new Battle({
    members: [member('w', true), member('ally', false)],
    policy: [{ unit: 'w', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel,
  })
  const debuff = (enemy: string, id: string, chance = 1, source = 'w') => battle.applyDebuff({ id, target: enemy, source, chance })
  const held = (unit: string, id: string) => battle.timeline.modifiers.get(unit, id)
  const module = () => battle.member('w').equipmentInstances[0]!
  const stacks = (enemy = 'enemy2') => module().attackerState!(enemy).lightConeConditionals!.dotVulnStacks
  const spdBuff = (unit: string) =>
    unit === 'w'
      ? module().attackerState!('enemy2').lightConeConditionals!.spdBuff
      : module().teammateState!(battle.member(unit), 'enemy2').lightConeConditionals!.spdBuff
  const attack = (who: string, enemy = 'enemy2') => {
    aim = enemy
    battle.member(who).instance.actions.basic!.use()
  }
  let serial = 0
  const turn = (unit: string, stopAfter: 'turnStart' | 'turnEnd' = 'turnEnd') => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.modifiers.tick(info, 'turnStart')
    if (stopAfter === 'turnEnd') battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  return { battle, debuff, held, stacks, spdBuff, attack, turn }
}

describe('Why Does the Ocean Sing', () => {
  it('is light cone 23047', () => {
    expect(WhyDoesTheOceanSing).toMatchObject({ kind: 'lightCone', id: '23047', name: 'Why Does the Ocean Sing' })
  })

  it('a debuff from the wearer brings Enthrallment; one from a teammate does not', () => {
    const t = setup()
    t.debuff('enemy1', 'theirs', 1, 'ally')
    expect(t.held('enemy1', ENTHRALLMENT)).toBeUndefined()
    t.debuff('enemy2', 'mine')
    expect([t.battle.presence('enemy2', ENTHRALLMENT), t.battle.presence('enemy3', ENTHRALLMENT)]).toEqual([1, 0])
  })

  it('Enthrallment is as likely as the debuffs that bring it: 0.5, then 0.75', () => {
    const t = setup()
    t.debuff('enemy2', 'a', 0.5)
    expect(t.battle.presence('enemy2', ENTHRALLMENT)).toBeCloseTo(0.5, 9)
    t.debuff('enemy2', 'a', 0.5)
    expect(t.battle.presence('enemy2', ENTHRALLMENT)).toBeCloseTo(0.75, 9)
    expect(t.stacks()).toBe(0)
  })

  it('stacks count the wearer\'s certain debuffs, Enthrallment among them, to 6, as attacker and teammate', () => {
    const t = setup()
    t.debuff('enemy2', 'theirs', 1, 'ally')
    t.debuff('enemy2', 'unsure', 0.5)
    expect(t.stacks()).toBe(0)
    t.debuff('enemy2', 'd1')
    expect(t.stacks()).toBe(2)
    for (let n = 2; n <= 4; n++) t.debuff('enemy2', `d${n}`)
    expect(t.stacks()).toBe(5)
    for (let n = 5; n <= 9; n++) t.debuff('enemy2', `d${n}`)
    expect(t.stacks()).toBe(6)
    expect(t.stacks('enemy1')).toBe(0)
    const asTeammate = t.battle.member('w').equipmentInstances[0]!.teammateState!(t.battle.member('ally'), 'enemy2')
    expect(asTeammate.lightConeConditionals!.dotVulnStacks).toBe(6)
  })

  for (const [superimposition, spd] of [[1, 0.1], [5, 0.2]] as const) {
    it(`S${superimposition}: whoever attacks an Enthralled enemy gets SPD +${spd * 100}%`, () => {
      const t = setup(superimposition)
      t.debuff('enemy2', 'mine')
      t.attack('ally', 'enemy1')
      expect(t.held('ally', ENTHRALL_SPD)).toBeUndefined()
      expect(t.spdBuff('ally')).toBe(false)
      t.attack('ally')
      expect(t.held('ally', ENTHRALL_SPD)!.spdPct).toBe(spd)
      expect([t.spdBuff('ally'), t.spdBuff('w')]).toEqual([true, false])
      t.attack('w')
      expect(t.spdBuff('w')).toBe(true)
    })
  }

  it('Enthrallment lasts 3 enemy turns and ends at the end of the third', () => {
    const t = setup()
    t.debuff('enemy2', 'mine')
    t.turn('enemy2')
    t.turn('enemy2')
    t.turn('enemy2', 'turnStart')
    expect(t.held('enemy2', ENTHRALLMENT)).toBeDefined()
    t.turn('enemy2')
    expect(t.held('enemy2', ENTHRALLMENT)).toBeUndefined()
  })

  it('the SPD lasts 3 turns of its holder and ends at the end of the third', () => {
    const t = setup()
    t.debuff('enemy2', 'mine')
    t.attack('ally')
    t.turn('ally')
    t.turn('ally')
    t.turn('ally', 'turnStart')
    expect(t.held('ally', ENTHRALL_SPD)).toBeDefined()
    t.turn('ally')
    expect(t.held('ally', ENTHRALL_SPD)).toBeUndefined()
  })

  it('a downed wearer takes Enthrallment away; a downed teammate does not', () => {
    const t = setup()
    t.debuff('enemy2', 'mine')
    t.battle.timeline.bus.emit('unitDowned', { unit: 'ally', at: 0 })
    expect(t.held('enemy2', ENTHRALLMENT)).toBeDefined()
    t.battle.timeline.bus.emit('unitDowned', { unit: 'w', at: 0 })
    expect(t.held('enemy2', ENTHRALLMENT)).toBeUndefined()
  })
})

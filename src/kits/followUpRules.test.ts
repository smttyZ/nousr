import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { DuranDynastyOfRunningWolves, TheAshblazingGrandDuke } from '../equipment'
import { lightConeWithoutBehaviour } from '../equipment/equipment'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { AventurineWaveflair } from './aventurineWaveflair'
import { Feixiao } from './feixiao'
import type { Kit } from './kit'
import { MortenaxBlade } from './mortenaxBlade'
import { Moze } from './moze'
import { Topaz } from './topaz'

/** "... is considered as launching a Follow-Up ATK" (`Battle.countAsFollowUp`), for every character whose text says it. */

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const hit = Array.from({ length: 3 }, () => ({ damage: 1000, scaling: 1 }))
const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, UNIQUE: hit, ELATION_SKILL: hit, BREAK: hit, EXTRA: hit }),
}

/** An ally whose Ultimate attacks or does not. */
const ally = (attacks: boolean): Kit => ({
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
      ultimate: {
        kind: 'ultimate',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {
          if (attacks) battle.attack({ attacker: self.key, ability: 'ULT', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, kit: Kit, eidolon = 0, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key, kit, eidolon, affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: kit.characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
  ...extra,
})

const start = (members: MemberSetup[]) => {
  const battle = new Battle({ members, policy: [], profile, enemyCount: 3, weaknesses: 'all', cycles: 1, start: { energy: 1, skillPoints: 5, techniques: false }, kernel })
  const seen: string[] = []
  // At the start and at the end the answer is the same one.
  battle.timeline.bus.on('actionStarted', (a) => seen.push(`${a.actor}.${a.action}:${a.followUp}`))
  const ended: string[] = []
  battle.timeline.bus.on('actionUsed', (a) => ended.push(`${a.actor}.${a.action}:${a.followUp}`))
  for (const m of members) battle.member(m.key).instance.onBattleStart?.({ techniques: false })
  const use = (who: string, what: string) => {
    battle.party.setEnergy(who, battle.party.get(who).maxEnergy)
    battle.member(who).instance.actions[what]!.use()
  }
  return { battle, seen, ended, use }
}

describe('actions that also count as launching a Follow-Up ATK', () => {
  it('nobody else\'s do, and a Follow-Up ATK always does', () => {
    const t = start([member('ally', ally(true))])
    t.use('ally', 'basic')
    t.use('ally', 'ultimate')
    t.battle.performAction('ally', 'x', 'followUp', () => {})
    expect(t.seen).toEqual(['ally.basic:false', 'ally.ultimate:false', 'ally.x:true'])
    expect(t.ended).toEqual(t.seen)
  })

  it('Feixiao and Moze: the Ultimate, not the Skill, and not a teammate\'s', () => {
    for (const kit of [Feixiao, Moze]) {
      const t = start([member('me', kit), member('ally', ally(true))])
      t.battle.member('me').instance.actions.skill!.use()
      // Feixiao's Ultimate is paid for with ally attacks.
      for (let i = 0; i < (kit === Feixiao ? 30 : 1); i++) t.use('ally', 'ultimate')
      t.use('me', 'ultimate')
      expect(t.seen).toContain('me.skill:false')
      expect(t.seen).toContain('me.ultimate:true')
      expect(t.seen).toContain('ally.ultimate:false')
      expect([...t.ended].sort()).toEqual([...t.seen].sort())
    }
  })

  it('Topaz: Skill and Basic ATK, not the Ultimate', () => {
    const t = start([member('me', Topaz)])
    t.use('me', 'basic')
    t.use('me', 'skill')
    t.use('me', 'ultimate')
    expect(t.seen).toEqual(expect.arrayContaining(['me.basic:true', 'me.skill:true', 'me.ultimate:false']))
  })

  it('Aventurine • Waveflair: his Elation Skill, while he is the only Elation character', () => {
    const run = (others: MemberSetup[]) => {
      const t = start([member('me', AventurineWaveflair), ...others])
      t.battle.performAction('me', 'cheers', 'elationSkill', () => {})
      return t.seen.at(-1)
    }
    expect(run([])).toBe('me.cheers:true')
    expect(run([member('other', { ...ally(true), path: 'Elation' })])).toBe('me.cheers:false')
  })

  it('Mortenax Blade E2: every ally Ultimate that deals damage; one that deals none counts only until that is seen', () => {
    const run = (eidolon: number, attacks: boolean) => {
      const t = start([member('me', MortenaxBlade, eidolon), member('ally', ally(attacks))])
      t.use('ally', 'ultimate')
      t.use('ally', 'ultimate')
      return t.seen.filter((x) => x.startsWith('ally.ultimate'))
    }
    expect(run(2, true)).toEqual(['ally.ultimate:true', 'ally.ultimate:true'])
    expect(run(2, false)).toEqual(['ally.ultimate:true', 'ally.ultimate:false'])
    expect(run(1, true)).toEqual(['ally.ultimate:false', 'ally.ultimate:false'])
  })

  it('relics see it: Duran\'s Merit from Topaz\'s Basic ATK, the Grand Duke\'s stacks from the hits of Feixiao\'s Ultimate', () => {
    const lightCone = lightConeWithoutBehaviour({ id: '20000', name: 'none', reason: 'test' })
    const topaz = start([member('me', Topaz, 0, { equipment: { lightCone, sets: [{ module: DuranDynastyOfRunningWolves, pieces: 2 }] } })])
    const stacks = (t: typeof topaz, id: string) => t.battle.timeline.modifiers.get('me', id)?.stacks ?? 0
    expect(stacks(topaz, 'set.315.merit')).toBe(0)
    topaz.use('me', 'basic')
    expect(stacks(topaz, 'set.315.merit')).toBe(1)

    const feixiao = start([member('me', Feixiao, 0, { equipment: { lightCone, sets: [{ module: TheAshblazingGrandDuke, pieces: 4 }] } }), member('ally', ally(true))])
    for (let i = 0; i < 20; i++) feixiao.use('ally', 'ultimate')
    feixiao.battle.member('me').instance.actions.basic!.use()
    const before = stacks(feixiao, 'set.115.stacks')
    feixiao.use('me', 'ultimate')
    expect([before, stacks(feixiao, 'set.115.stacks')]).toEqual([1, 7])
  })
})

import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import type { LightConeModule } from './equipment'

/**
 * Though Worlds Apart (23051), from the in-game text (`node tools/gamedata/lc-text.mjs 23051`), the ability script
 * (`ability-script.mjs --lc 23051`) and Fribbels' `lightcone/5star/ThoughWorldsApart.ts`. ATK +64 to 128% (a stat). "When the wearer
 * uses Ultimate, restores HP equal to 10% of the wearer's ATK for all allies, and additionally restores HP equal to 10% of the
 * wearer's ATK for the character with the lowest current HP, and grants Redoubt to all allies for 3 turn(s). Targets with Redoubt
 * deal 24% increased DMG, which further increases by 12% if the targets have summons."
 *
 * - Redoubt and the heals come BEFORE the Ultimate (script: `OnBeforeSkillUse`), so the Ultimate has Redoubt.
 * - The heals carry the wearer's Outgoing Healing Boost. The first goes to every ally, memosprites included (the text's "all
 *   allies"; the script names `AllTeamMember`); the second to the character with the lowest current HP after it.
 * - "If the targets have summons" is read when Redoubt is given (script: `OnStack` counts the holder's servant and summons), for
 *   each ally on its own. Fribbels adds that part from a fixed list of characters instead, so its `dmgBoost` switch is kept off and
 *   the DMG is injected here.
 * - Every ally counts its own turns, at their end. A memosprite's hits are priced as its owner's: its own Redoubt decides while it
 *   is the unit acting, and the summon part is its owner's.
 *
 * IN-GAME CHECK: that a summon that is not a memosprite (Souldragon, Lightning-Lord) counts as "summons".
 * IN-GAME CHECK: that the 3 turns are counted at the end of each holder's turn.
 * The passive works only for a wearer on the Path of Preservation (Fribbels drops it for any other, so the module does nothing then).
 */

const HEAL = [0.1, 0.125, 0.15, 0.175, 0.2] as const
const DMG = [0.24, 0.3, 0.36, 0.42, 0.48] as const
const SUMMON_DMG = [0.12, 0.15, 0.18, 0.21, 0.24] as const
const TURNS = 3

export const ThoughWorldsApart: LightConeModule = {
  kind: 'lightCone',
  id: '23051',
  name: 'Though Worlds Apart',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Preservation') return {}
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const share = HEAL[level - 1]
    const dmg = DMG[level - 1]
    const summonDmg = SUMMON_DMG[level - 1]
    if (share === undefined || dmg === undefined || summonDmg === undefined) {
      throw new Error(`Though Worlds Apart: superimposition must be 1 to 5, got ${level}`)
    }
    const id = `lightcone.23051.redoubt:${me}`
    /** Stacks of the modifier: 2 when the holder's owner had a summon or memosprite when it was given, else 1. */
    const WITH_SUMMON = 2

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      for (const member of battle.members) {
        if (party.get(member.key).downed) continue
        const memosprites = battle.memospritesOf(member.key)
        const stacks = memosprites.length > 0 || battle.summonsOf(member.key).length > 0 ? WITH_SUMMON : 1
        for (const unit of [member.key, ...memosprites]) {
          timeline.modifiers.apply({ id, target: unit, source: me, stacks, duration: { turns: TURNS, tick: 'turnEnd' } })
        }
      }

      const stats = battle.combatStats(me)
      const amount = share * stats.ATK * (1 + stats.OHB)
      const characters: UnitId[] = []
      for (const member of battle.members) {
        if (party.get(member.key).downed) continue
        characters.push(member.key)
        for (const unit of [member.key, ...battle.memospritesOf(member.key)]) if (party.has(unit)) party.heal(unit, amount, me)
      }
      let lowest: UnitId | undefined
      for (const key of characters) if (lowest === undefined || party.get(key).hp < party.get(lowest).hp) lowest = key
      if (lowest !== undefined) party.heal(lowest, amount, me)
    })

    /** The injected DMG for `owner`'s hit right now: nothing without Redoubt. */
    const buffs = (owner: string, target: InjectedBuff['target']): InjectedBuff[] => {
      const acting = timeline.activeTurn?.unit
      const unit = acting !== undefined && battle.isMemosprite(acting) && battle.ownerOf(acting) === owner ? acting : owner
      const redoubt = timeline.modifiers.get(unit, id)
      if (redoubt === undefined) return []
      const value = dmg + (redoubt.stacks === WITH_SUMMON ? summonDmg : 0)
      return [{ stat: 'DMG_PERCENT', value, target, label: 'Though Worlds Apart: Redoubt' }]
    }

    return {
      attackerState: () => ({ lightConeConditionals: { dmgBoost: false }, injectedBuffs: buffs(me, 'selfAndMemosprite') }),
      teammateState: (attacker) => ({ lightConeConditionals: { dmgBoost: false }, injectedBuffs: buffs(attacker.key, 'team') }),
    }
  },
}

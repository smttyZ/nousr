import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Rise and Sing (23063), from the in-game text (`node tools/gamedata/lc-text.mjs 23063`), the ability script
 * (`ability-script.mjs --lc 23063`) and Fribbels' `lightcone/5star/RiseAndSing.ts`. Max HP +30 to 60% (a stat). "After the wearer uses
 * their Ultimate, recovers 1 Skill Point. After entering combat, the wearer's action is Advanced Forward by 30% (32.5 / 35 / 37.5 /
 * 40%), and obtains New Melody, lasting for 2 turn(s). While the wearer has New Melody, all allies' SPD increases by 20% (25 / 30 /
 * 35 / 40%)."
 *
 * - The advance and New Melody are given once, on the timeline's `battleStart` (script: `OnEnterBattle`, wave 1).
 * - The SPD is a timeline modifier on every ally character and memosprite, all counted on the WEARER's turns (it is the wearer's
 *   New Melody), at their end. A memosprite that joins while it lasts gets the turns that are left. It ends if the wearer is downed
 *   (script: `RemoveWhenCasterDead`). Fribbels' `newMelodySpdBuff` (default on) follows it for the SPD the damage pricing reads.
 * - The Skill Point comes after the Ultimate.
 *
 * IN-GAME CHECK: that the 2 turns are counted at the end of the wearer's turns.
 * The passive works only for a wearer on the Path of Remembrance (Fribbels drops it for any other, so the module does nothing then).
 */

const ADVANCE = [0.3, 0.325, 0.35, 0.375, 0.4] as const
const SPD = [0.2, 0.25, 0.3, 0.35, 0.4] as const
const TURNS = 2

export const RiseAndSing: LightConeModule = {
  kind: 'lightCone',
  id: '23063',
  name: 'Rise and Sing',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Remembrance') return {}
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const advance = ADVANCE[level - 1]
    const spdPct = SPD[level - 1]
    if (advance === undefined || spdPct === undefined) throw new Error(`Rise and Sing: superimposition must be 1 to 5, got ${level}`)
    const id = `lightcone.23063.new_melody:${me}`

    const give = (unit: UnitId, turns: number) => {
      if (party.get(unit).downed) return
      timeline.modifiers.apply({
        id,
        target: unit,
        source: me,
        spdPct,
        duration: { turns, tick: 'turnEnd', clock: me, countApplicationTurn: false },
      })
    }
    const everyAlly = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)])

    timeline.bus.on('battleStart', () => {
      if (party.get(me).downed) return
      for (const ally of everyAlly()) give(ally, TURNS)
      timeline.advance(me, advance)
    })
    timeline.bus.on('memospriteAdded', ({ unit }) => {
      const own = timeline.modifiers.get(me, id)
      if (own === undefined) return
      // Added during the wearer's own turn, this turn's end counts for it as it does for the wearer's.
      const during = timeline.activeTurn?.unit === me && own.appliedInTurn !== timeline.activeTurn.serial
      timeline.modifiers.apply({
        id,
        target: unit,
        source: me,
        spdPct,
        duration: { turns: own.turnsLeft!, tick: 'turnEnd', clock: me, countApplicationTurn: during },
      })
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      for (const ally of everyAlly()) timeline.modifiers.remove(ally, id)
    })
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'ultimate') battle.gainSkillPoints(1, me)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { newMelodySpdBuff: timeline.modifiers.has(me, id) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { newMelodySpdBuff: timeline.modifiers.has(attacker.key, id) } }),
    }
  },
}

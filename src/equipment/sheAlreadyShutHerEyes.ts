import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * She Already Shut Her Eyes (23011), from the in-game text (`node tools/gamedata/lc-text.mjs 23011`), the ability script
 * (`ability-script.mjs --lc 23011`) and Fribbels' `lightcone/5star/SheAlreadyShutHerEyes.ts`. Max HP +24 to 40% and Energy
 * Regeneration Rate +12 to 20% (stats). "When the wearer's HP is reduced, all allies' DMG dealt increases by 9% (10.5 / 12 / 13.5 /
 * 15%), lasting for 2 turn(s). At the start of every wave, restores HP to all allies by an amount equal to 80% (85 / 90 / 95 / 100%)
 * of their respective lost HP."
 *
 * - "HP is reduced" is HP actually lost, after Shields, from a hit, damage redirected to the wearer, or HP the wearer or an ally
 *   spends (script: any negative `OnHPChange`).
 * - Once between two turn ends (script: a flag cleared at every turn's end).
 * - Every ally holds its own buff and counts its own turns, at their end; the turn it is gained in does not count. A memosprite's
 *   hits are priced as its owner's, so while a memosprite is the unit acting its own buff decides (as Memory's Curtain Never Falls).
 *   Fribbels' `hpLostDmgBuff` (default on) follows it.
 * - Falls away if the wearer is downed (script: `RemoveWhenCasterDead`).
 *
 * IN-GAME CHECK: that the 2 turns are counted at the end of each holder's turn.
 * IN-GAME CHECK: that "once between two turn ends" is how often it can be refreshed (from the script, not the text).
 * NOT MODELLED: the wave-start heal (the battle starts at full HP and has one wave).
 * The passive works only for a wearer on the Path of Preservation (Fribbels drops it for any other, so the module does nothing then).
 */

const TURNS = 2

export const SheAlreadyShutHerEyes: LightConeModule = {
  kind: 'lightCone',
  id: '23011',
  name: 'She Already Shut Her Eyes',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Preservation') return {}
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`She Already Shut Her Eyes: superimposition must be 1 to 5, got ${level}`)
    const id = `lightcone.23011.dmg:${me}`
    let triggered = false

    const everyAlly = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)])

    timeline.bus.on('hpLost', ({ unit, amount }) => {
      if (unit !== me || !(amount > 0) || triggered || party.get(me).downed) return
      triggered = true
      for (const ally of everyAlly()) {
        if (party.get(ally).downed) continue
        timeline.modifiers.apply({ id, target: ally, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })
    timeline.bus.on('turnEnd', () => {
      triggered = false
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      for (const ally of everyAlly()) timeline.modifiers.remove(ally, id)
    })

    /** Whether the buff is on the unit that is acting for `owner` right now. */
    const holds = (owner: string): boolean => {
      const acting = timeline.activeTurn?.unit
      const unit = acting !== undefined && battle.isMemosprite(acting) && battle.ownerOf(acting) === owner ? acting : owner
      return timeline.modifiers.has(unit, id)
    }

    return {
      attackerState: () => ({ lightConeConditionals: { hpLostDmgBuff: holds(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { hpLostDmgBuff: holds(attacker.key) } }),
    }
  },
}

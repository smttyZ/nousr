import { actingUnit } from './actingUnit'
import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Unto Tomorrow's Morrow (21055), from the 4.7.0 in-game text (`lc-text.mjs 21055`) and script (`ability-script.mjs --lc 21055`).
 * Text: Outgoing Healing +12% (15/18/21/24%). "When an ally target's current HP percentage is greater than or equal to 50%,
 * increases the DMG dealt by 12% (14/16/18/20%)."
 *
 * The healing is always on and Fribbels adds it. Fribbels' FullTeam switch `hp50DmgBoost` (default on) is set from the
 * attacker's own HP (the memosprite's while it is acting), and off once the wearer is downed (`RemoveWhenCasterDead`). Two
 * wearers stack (`ReplaceByCaster`).
 */
export const UntoTomorrowsMorrow: LightConeModule = {
  kind: 'lightCone',
  id: '21055',
  name: "Unto Tomorrow's Morrow",

  create(battle, wearer) {
    const me = wearer.key
    superimpositionOf(wearer, "Unto Tomorrow's Morrow")
    const state = (attacker: string) => {
      const unit = battle.party.get(actingUnit(battle, attacker))
      return { lightConeConditionals: { hp50DmgBoost: !battle.party.get(me).downed && unit.hp >= 0.5 * unit.maxHp } }
    }
    return { attackerState: () => state(me), teammateState: (attacker) => state(attacker.key) }
  },
}

import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Concert for Two (21043), from the 4.7.0 in-game text (`lc-text.mjs 21043`) and script (`ability-script.mjs --lc 21043`).
 * Text: DEF +16% (20/24/28/32%). "For every on-field character that has a Shield, the DMG dealt by the wearer increases by 4%
 * (5/6/7/8%)."
 *
 * The DEF is always on and Fribbels adds it. Fribbels' slider `teammateShieldStacks` (0 to 4, default 4) is set to the number
 * of characters, the wearer included, that hold a shield now.
 *
 * IN-GAME CHECK: memosprites are not counted (the text says "character").
 */
export const ConcertForTwo: LightConeModule = {
  kind: 'lightCone',
  id: '21043',
  name: 'Concert for Two',

  create(battle, wearer) {
    superimpositionOf(wearer, 'Concert for Two')
    return {
      attackerState: () => {
        const shielded = battle.members.filter((m) => !battle.party.get(m.key).downed && battle.party.shield(m.key) > 0).length
        return { lightConeConditionals: { teammateShieldStacks: Math.min(4, shielded) } }
      },
    }
  },
}

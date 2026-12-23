import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Amber (20003), from the 4.7.0 in-game text (`lc-text.mjs 20003`) and script (`ability-script.mjs --lc 20003`).
 * Text: DEF +16% (20/24/28/32%). "If the wearer's current HP percentage is lower than 50%, increases their DEF by a further 16%
 * (20/24/28/32%)."
 *
 * The first DEF is always on and Fribbels adds it. Fribbels' switch `hp50DefBuff` (default on) is set from the wearer's live HP.
 *
 * NOT MODELLED: the further DEF does not lower the damage the wearer takes (the party's DEF is its out-of-combat one); it
 * reaches what the kernel prices (damage, healing and shields that scale with DEF).
 */
export const Amber: LightConeModule = {
  kind: 'lightCone',
  id: '20003',
  name: 'Amber',

  create(battle, wearer) {
    const me = wearer.key
    superimpositionOf(wearer, 'Amber')
    return {
      attackerState: () => {
        const { hp, maxHp } = battle.party.get(me)
        return { lightConeConditionals: { hp50DefBuff: hp < 0.5 * maxHp } }
      },
    }
  },
}

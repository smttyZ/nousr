import type { SetModule } from './equipment'

/**
 * Knight of Purity Palace (set 103), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 103`) and script
 * (`ability-script.mjs --set 103`: `ShieldAddedRatio`). 2 pieces: DEF +15%, a stat Fribbels adds itself. 4 pieces: Shields the
 * wearer creates absorb up to 20% more.
 *
 * NOT MODELLED: the 4-piece bonus. A kit works out its own shield amounts (and their caps) and has no place to add to them, so a
 * 4-piece wearer that creates a Shield stops the run instead of reporting a shield 20% too small. A wearer that creates none
 * loses nothing.
 */
export const KnightOfPurityPalace: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Knight of Purity Palace',
  setId: '103',

  create(battle, wearer, pieces) {
    const me = wearer.key
    if (pieces === 4) {
      battle.timeline.bus.on('shieldGranted', ({ source }) => {
        if (source !== me) return
        throw new Error(
          `NOT MODELLED: Knight of Purity Palace 4-piece on ${me} raises the Shields it creates by 20%, which the kit's ` +
            'shield amounts do not include. Use another set.',
        )
      })
    }
    return {}
  },
}

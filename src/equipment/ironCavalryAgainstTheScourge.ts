import { setWithoutBehaviour } from './equipment'

/**
 * Iron Cavalry Against the Scourge (set 119), from the 4.7 in-game text (`node tools/gamedata/lc-text.mjs --set 119`); script:
 * `ability-script.mjs --set 119`. 2 pieces: Break Effect +16%. 4 pieces: at 150% Break Effect the wearer's Break DMG ignores
 * 10% DEF; at 250% its Super Break DMG additionally ignores 15%.
 *
 * Fribbels (IronCavalryAgainstTheScourge.ts) reads the live Break Effect itself and needs no conditional.
 *
 * NOT MODELLED: part of the Super Break DEF ignore. The script (`MRelic_119_Sub`) gives Super Break DMG the 10% from 150% and
 * 10% + 15% from 250%; Fribbels gives it 0% and 15%. A module cannot inject a buff, so Super Break DMG is UNDERSTATED.
 */
export const IronCavalryAgainstTheScourge = setWithoutBehaviour({
  type: 'relic',
  name: 'Iron Cavalry Against the Scourge',
  setId: '119',
  reason: 'Fribbels derives both DEF ignores from the live Break Effect (its Super Break value is 10% short of the script: see the header)',
})

import { lightConeWithoutBehaviour } from './equipment'

/**
 * Only Silence Remains (21003), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21003`) and its script
 * (`ability-script.mjs --lc 21003`): ATK +16% to 32%, and CRIT Rate +12% to 24% with 2 or fewer enemies on the field. The script
 * re-counts the enemies when one dies, escapes or appears. Fribbels makes the check from the enemy count it is given, and enemies
 * never die here, so there is nothing for a module to supply.
 */
export const OnlySilenceRemains = lightConeWithoutBehaviour({
  id: '21003',
  name: 'Only Silence Remains',
  reason: 'its one conditional, 2 or fewer enemies, is checked by Fribbels from the enemy count, which never changes in a battle',
})

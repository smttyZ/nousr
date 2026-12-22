import { lightConeWithoutBehaviour } from './equipment'

/**
 * Eyes of the Prey (light cone 21008): "Increases the wearer's Effect Hit Rate by 20% and increases DoT by 24%." (S1,
 * `node tools/gamedata/lc-text.mjs 21008`). Both are always on: the stat comes with the light cone and Fribbels boosts DoT itself.
 */
export const EyesOfThePrey = lightConeWithoutBehaviour({
  id: '21008',
  name: 'Eyes of the Prey',
  reason: 'always-on Effect Hit Rate and DoT boost, both applied by Fribbels',
})

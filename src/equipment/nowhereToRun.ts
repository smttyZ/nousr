import { lightConeWithoutBehaviour } from './equipment'

/**
 * Nowhere to Run (21033): "Increases the wearer's ATK by 24% (to 48%). Whenever the wearer defeats an enemy, they restore HP equal to
 * 12% (to 24%) of their ATK." (`node tools/gamedata/lc-text.mjs 21033`). The ATK is added by Fribbels. NOT MODELLED: the heal, which
 * needs a defeat (script: `OnTriggerDeath`) and enemies never die.
 */
export const NowhereToRun = lightConeWithoutBehaviour({
  id: '21033',
  name: 'Nowhere to Run',
  reason: 'always-on ATK applied by Fribbels; its other effect needs an enemy to be defeated, which never happens',
})

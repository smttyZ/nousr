import { lightConeWithoutBehaviour } from './equipment'

/**
 * The Flower Remembers (21057): "Increases the wearer's CRIT DMG by 24% (to 40%). The CRIT DMG dealt by the wearer's memosprite
 * increases by 24% (to 48%)." (`node tools/gamedata/lc-text.mjs 21057`). Nothing conditional: a memosprite that is not on the field
 * deals no damage. Fribbels adds the wearer's CRIT DMG, and its `memoCdBoost` is on by default and reaches the memosprite's hits only.
 */
export const TheFlowerRemembers = lightConeWithoutBehaviour({
  id: '21057',
  name: 'The Flower Remembers',
  reason: 'always-on CRIT DMG of the wearer and its memosprite, both applied by Fribbels',
})

import { lightConeWithoutBehaviour } from './equipment'

/**
 * A Trail of Bygone Blood (21058): "Increases the wearer's CRIT Rate by 12% (to 20%). The Skill DMG and Ultimate DMG dealt by the
 * wearer increase by 24% (to 40%)." (`node tools/gamedata/lc-text.mjs 21058`). Nothing conditional. Fribbels adds the CRIT Rate, and
 * its `skillUltDmgBoost` is on by default, so there is nothing to supply.
 */
export const ATrailOfBygoneBlood = lightConeWithoutBehaviour({
  id: '21058',
  name: 'A Trail of Bygone Blood',
  reason: 'always-on CRIT Rate and Skill and Ultimate DMG, both applied by Fribbels',
})

import { lightConeWithoutBehaviour } from './equipment'

/**
 * Collapsing Sky (20002): "The wearer's Basic ATK and Skill deal 20% (to 40%) more DMG." (`node tools/gamedata/lc-text.mjs 20002`).
 * Nothing conditional (script: `OnBeforeHitAll`, attack types Normal and BPSkill). Fribbels' `basicSkillDmgBuff` is on by default and
 * boosts exactly those two damage types, so there is nothing to supply.
 */
export const CollapsingSky = lightConeWithoutBehaviour({
  id: '20002',
  name: 'Collapsing Sky',
  reason: 'always-on Basic ATK and Skill DMG, applied by Fribbels (basicSkillDmgBuff, on by default)',
})

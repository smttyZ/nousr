import type { LightConeModule } from './equipment'

/**
 * Landau's Choice (21009), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21009`) and script
 * (`ability-script.mjs --lc 21009`). The wearer is more likely to be attacked and takes 16% less damage (18, 20, 22, 24% at
 * superimpositions 2 to 5). The text gives no number for the aggro: `EquipmentSkillConfig.json` has 2 (+200%) at every level, the
 * `AggroAddedRatio` of the script. Both act on the party; Fribbels' conditional only reduces damage taken in its EHP figure.
 */

const AGGRO = 2
const REDUCTION = [0.16, 0.18, 0.2, 0.22, 0.24]
const KEY = 'lightcone.21009'

export const LandausChoice: LightConeModule = {
  kind: 'lightCone',
  id: '21009',
  name: "Landau's Choice",

  create(battle, wearer) {
    const reduction = REDUCTION[wearer.kernel.unit.superimposition - 1]
    if (reduction === undefined) {
      throw new Error(`Landau's Choice: superimposition must be 1 to 5, got ${wearer.kernel.unit.superimposition}`)
    }
    battle.party.setAggroModifier(wearer.key, KEY, AGGRO)
    battle.party.setDamageReduction(wearer.key, KEY, reduction)
    return {}
  },
}

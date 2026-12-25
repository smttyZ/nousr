import type { LightConeModule } from './equipment'

/**
 * Subscribe for More! (21017), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21017`) and script
 * (`ability-script.mjs --lc 21017`). The Hunt. "The wearer's Basic ATK and Skill deals 24% (to 48%) more DMG. This effect
 * increases by an extra 24% (to 48%) when the wearer's current Energy reaches its max level."
 *
 * Fribbels adds the first share always and the extra one with the switch `maxEnergyDmgBoost` (on by default). The module sets the
 * switch from the live Energy at every pricing (the script compares it before each hit).
 *
 * A wearer with no Energy bar (max 0) never counts as full.
 */

const EPS = 1e-9

export const SubscribeForMore: LightConeModule = {
  kind: 'lightCone',
  id: '21017',
  name: 'Subscribe for More!',

  create(battle, wearer) {
    const me = wearer.key
    const full = (): boolean => {
      const { energy, maxEnergy } = battle.party.get(me)
      return maxEnergy > 0 && energy >= maxEnergy - EPS
    }
    return { attackerState: () => ({ lightConeConditionals: { maxEnergyDmgBoost: full() } }) }
  },
}

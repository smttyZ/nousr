import type { LightConeModule } from './equipment'

/**
 * Planetary Rendezvous (21011), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21011`), the script
 * (`ability-script.mjs 1009 --lc 21011`) and Fribbels' `lightcone/4star/PlanetaryRendezvous.ts`. After entering battle, allies
 * dealing the wearer's DMG type deal 12% to 24% more DMG (by superimposition).
 *
 * Fribbels has the whole effect, element test included (`alliesSameElement`). The module only keeps it on while the wearer stands:
 * the script's modifiers go when their caster dies (`RemoveWhenCasterDead`). Two wearers of the same element: Fribbels adds both,
 * while the script's modifiers replace one another by caster.
 *
 * IN-GAME CHECK: whether two Planetary Rendezvous of the same element stack (the script's `ReplaceByCaster` replaces only per
 * caster, which reads as yes, as Fribbels does).
 */
export const PlanetaryRendezvous: LightConeModule = {
  kind: 'lightCone',
  id: '21011',
  name: 'Planetary Rendezvous',

  create(battle, wearer) {
    const on = () => !battle.party.get(wearer.key).downed
    const state = () => ({ lightConeConditionals: { alliesSameElement: on() } })
    return { attackerState: state, teammateState: state }
  },
}
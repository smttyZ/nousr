import type { EquipmentInstance, SetModule, SetPieces } from './equipment'

/**
 * Passerby of Wandering Cloud (set 101), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 101`).
 * 2 pieces: Outgoing Healing +10%, always on (Fribbels adds it). 4 pieces: "At the start of the battle, immediately
 * regenerates 1 Skill Point for allies."
 *
 * Given on the timeline's `battleStart`: the battle sets the starting Skill Points after the modules are created.
 */
export const PasserbyOfWanderingCloud: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Passerby of Wandering Cloud',
  setId: '101',

  create(battle, wearer, pieces: SetPieces): EquipmentInstance {
    if (pieces >= 4) battle.timeline.bus.on('battleStart', () => battle.gainSkillPoints(1, wearer.key))
    return {}
  },
}

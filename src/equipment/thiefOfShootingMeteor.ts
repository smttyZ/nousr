import type { SetModule } from './equipment'

/**
 * Thief of Shooting Meteor (set 111), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 111`) and script
 * (`ability-script.mjs --set 111`).
 * Summary: 2 pieces +16% Break Effect. 4 pieces another +16%, and after the wearer breaks an enemy's Weakness, 3 energy
 * (scaled by Energy Regeneration Rate: "regenerates"). The Break Effect is always on, and Fribbels adds it.
 */
const BREAK_ENERGY = 3

export const ThiefOfShootingMeteor: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Thief of Shooting Meteor',
  setId: '111',

  create(battle, wearer, pieces) {
    if (pieces === 4) {
      battle.timeline.bus.on('weaknessBroken', ({ attacker }) => {
        if (attacker === wearer.key) battle.party.gainEnergy(wearer.key, BREAK_ENERGY)
      })
    }
    return {}
  },
}

import type { SetModule } from './equipment'

/**
 * Penacony, Land of the Dreams (set 312), an ornament, from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 312`) and
 * the script (`ability-script.mjs --set 312`).
 * 2 pieces: the wearer's Energy Regeneration Rate +5% (always on, in the kernel's stats). All other allies of the wearer's Type deal
 * 10% more DMG. The script gives that modifier `RemoveWhenCasterDead`.
 *
 * Fribbels has two parts: a set switch that gives the wearer's memosprite the 10% (the memosprite is an "other ally" of her Type;
 * default on, supplied as such), and the team flag `teamOrnamentSet`, which Fribbels applies only to an attacker of the wearer's
 * element. The module gives the flag while the wearer stands.
 */

const NAME = 'Penacony, Land of the Dreams'

export const PenaconyLandOfTheDreams: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: NAME,
  setId: '312',

  create(battle, wearer) {
    const me = wearer.key
    return {
      attackerState: () => ({ setConditionals: { [NAME]: true } }),
      teammateState: () => (battle.party.get(me).downed ? {} : { teamOrnamentSet: NAME }),
    }
  },
}

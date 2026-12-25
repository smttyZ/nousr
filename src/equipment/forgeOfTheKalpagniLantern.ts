import type { SetModule } from './equipment'

/**
 * Forge of the Kalpagni Lantern (set 316), an ornament, from the 4.7 in-game text (`node tools/gamedata/lc-text.mjs --set 316`);
 * script: `ability-script.mjs --set 316`. SPD +6% (always on, Fribbels adds it). When the wearer hits an enemy that has Fire
 * Weakness, its Break Effect +40% for 1 turn. The script's event is `OnBeforeHit`, so the hit that triggers it already has it.
 *
 * The scenario's weaknesses are one list for every enemy (S5), so either every hit of the wearer's is on a Fire-weak enemy, and
 * each one refreshes the buff before it lands, or none is. The conditional is therefore on exactly when Fire is a weakness;
 * the 1 turn never runs out between two hits that could matter, and no modifier is kept for it.
 *
 * NOT MODELLED: a Fire Weakness implanted on one enemy (no per-enemy weaknesses), and the Break Effect being absent before the
 * wearer's first hit for anything that reads it outside an attack.
 */
export const ForgeOfTheKalpagniLantern: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: 'Forge of the Kalpagni Lantern',
  setId: '316',

  create(battle) {
    return {
      attackerState: () => ({
        setConditionals: {
          'Forge of the Kalpagni Lantern': battle.weaknesses === 'all' || battle.weaknesses.includes('Fire'),
        },
      }),
    }
  },
}

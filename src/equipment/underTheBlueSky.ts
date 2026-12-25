import type { LightConeModule } from './equipment'

/**
 * Under the Blue Sky (21019), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21019`) and ability script
 * (`ability-script.mjs --lc 21019`: the CRIT Rate is added only on `OnTriggerDeath`, a kill).
 * Summary: +ATK always (Fribbels adds it). After the wearer defeats an enemy, +CRIT Rate for 3 turns.
 *
 * Enemies never die (DESIGN.md, S6), so the CRIT Rate never happens: Fribbels' switch, on by default, is set off.
 */
export const UnderTheBlueSky: LightConeModule = {
  kind: 'lightCone',
  id: '21019',
  name: 'Under the Blue Sky',

  create() {
    return { attackerState: () => ({ lightConeConditionals: { defeatedEnemyCrBuff: false } }) }
  },
}

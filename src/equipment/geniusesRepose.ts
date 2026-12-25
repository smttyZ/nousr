import type { LightConeModule } from './equipment'

/**
 * Geniuses' Repose (21020), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21020`) and script
 * (`ability-script.mjs --lc 21020`). Erudition. "Increases the wearer's ATK by 16% (to 32%). When the wearer defeats an enemy,
 * the wearer's CRIT DMG increases by 24% (to 48%) for 3 turn(s)."
 *
 * Fribbels adds the ATK. Enemies never die here (DESIGN.md, S6), so the CRIT DMG never happens: its switch
 * `defeatedEnemyCdBuff`, on by default, is set off.
 */
export const GeniusesRepose: LightConeModule = {
  kind: 'lightCone',
  id: '21020',
  name: "Geniuses' Repose",
  create: () => ({ attackerState: () => ({ lightConeConditionals: { defeatedEnemyCdBuff: false } }) }),
}

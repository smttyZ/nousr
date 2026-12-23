import type { LightConeModule } from './equipment'

/**
 * Darting Arrow (20007), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 20007`) and script
 * (`ability-script.mjs --lc 20007`). The Hunt. "When the wearer defeats an enemy, increases ATK by 24% (to 48%) for 3 turn(s)."
 *
 * Enemies never die here (DESIGN.md, S6), so the ATK never happens. Fribbels' switch `defeatedEnemyAtkBuff` is on by default:
 * the module sets it off.
 */
export const DartingArrow: LightConeModule = {
  kind: 'lightCone',
  id: '20007',
  name: 'Darting Arrow',
  create: () => ({ attackerState: () => ({ lightConeConditionals: { defeatedEnemyAtkBuff: false } }) }),
}

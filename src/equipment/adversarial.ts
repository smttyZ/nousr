import type { LightConeModule } from './equipment'

/**
 * Adversarial (20014), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 20014`) and script
 * (`ability-script.mjs --lc 20014`). The Hunt. "When the wearer defeats an enemy, increases SPD by 10% (to 18%) for 2 turn(s)."
 *
 * Enemies never die here (DESIGN.md, S6), so the SPD never happens. Fribbels' switch `defeatedEnemySpdBuff` is on by default:
 * the module sets it off.
 */
export const Adversarial: LightConeModule = {
  kind: 'lightCone',
  id: '20014',
  name: 'Adversarial',
  create: () => ({ attackerState: () => ({ lightConeConditionals: { defeatedEnemySpdBuff: false } }) }),
}

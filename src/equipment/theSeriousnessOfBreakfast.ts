import type { LightConeModule } from './equipment'

/**
 * The Seriousness of Breakfast (21027), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21027`) and script
 * (`ability-script.mjs --lc 21027`). Erudition. "Increases the wearer's DMG by 12% (to 24%). For every enemy defeated by the
 * wearer, the wearer's ATK increases by 4% (to 8%), stacking up to 3 time(s)."
 *
 * Fribbels adds the DMG. Enemies never die here (DESIGN.md, S6), so there are never stacks: its slider `defeatedEnemyAtkStacks`,
 * 3 by default, is set to 0.
 */
export const TheSeriousnessOfBreakfast: LightConeModule = {
  kind: 'lightCone',
  id: '21027',
  name: 'The Seriousness of Breakfast',
  create: () => ({ attackerState: () => ({ lightConeConditionals: { defeatedEnemyAtkStacks: 0 } }) }),
}

import type { LightConeModule } from './equipment'

/**
 * This Is Me! (21030), from the 4.7.0 in-game text (`lc-text.mjs 21030`) and script (`ability-script.mjs --lc 21030`).
 * Text: DEF +16% (20/24/28/32%). "Increases the DMG of the wearer when they use their Ultimate by 60% (75/90/105/120%) of the
 * wearer's DEF. This effect only applies 1 time per enemy target during each use of the wearer's Ultimate."
 *
 * The DEF is always on and Fribbels adds it.
 *
 * NOT MODELLED: the Ultimate's DEF-based damage. It is flat damage added to the first hit on each enemy
 * (`AttackData_DamageValue`), Fribbels does not implement it (its switch `defScalingUltDmg` is off and does nothing), and no
 * injected buff or extra hit can add base damage to the Ultimate's own hits. The wearer's Ultimate is priced LOW by it.
 */
export const ThisIsMe: LightConeModule = {
  kind: 'lightCone',
  id: '21030',
  name: 'This Is Me!',
  create: () => ({}),
}

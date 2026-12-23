import type { LightConeModule } from './equipment'

/**
 * Lingering Tear (20024), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 20024`) and script
 * (`ability-script.mjs --lc 20024`). Elation. "When the Punchline held is 10 or more, the wearer's CRIT DMG increases by 20% (to 40%)."
 *
 * Fribbels prices the CRIT DMG (switch `cdBuff`, on by default). The module sets it from the live Punchline at every pricing
 * (script: it goes on and off as the count enters and leaves the range).
 */

const THRESHOLD = 10

export const LingeringTear: LightConeModule = {
  kind: 'lightCone',
  id: '20024',
  name: 'Lingering Tear',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Elation') return {}
    return { attackerState: () => ({ lightConeConditionals: { cdBuff: battle.elation.punchline >= THRESHOLD - 1e-9 } }) }
  },
}

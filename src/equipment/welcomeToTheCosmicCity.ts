import type { LightConeModule } from './equipment'

/**
 * Welcome to the Cosmic City (23057), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23057`) and the ability script
 * (`ability-script.mjs --lc 23057`, `Ability23057`).
 * Summary: SPD +18/21/24/27/30% (a stat, Fribbels adds it). The wearer's Elation DMG ignores 20/24/28/32/36% DEF (Fribbels'
 * `elationDefPen`). When the wearer uses Ultimate on themselves, 20/25/30/35/40 Punchline; once, and again after 3 Basic ATKs.
 *
 * The script: the Punchline comes before the Ultimate's own effects (`OnBeforeSkillUse`), and the Basic ATKs are counted after
 * each one (`OnAfterSkillUse`). So it is gained at `actionStarted` and the count at `actionUsed`. Both are the wearer's own
 * actions; an Enhanced Basic ATK is a Basic ATK.
 *
 * NOT MODELLED: the Punchline for any wearer whose Ultimate this module does not know to target only themselves. The engine does not
 * say whom an Ultimate targets, so it is a list (`SELF_ULTIMATES`, today Silver Wolf LV.999). Add a character there when its
 * Ultimate targets only itself.
 */

const PUNCHLINE = [20, 25, 30, 35, 40] as const
const BASICS_TO_RESET = 3
/** Elation characters whose Ultimate targets themselves and nobody else. */
const SELF_ULTIMATES: ReadonlySet<string> = new Set(['1506'])

export const WelcomeToTheCosmicCity: LightConeModule = {
  kind: 'lightCone',
  id: '23057',
  name: 'Welcome to the Cosmic City',

  create(battle, wearer) {
    const me = wearer.key
    const active = wearer.kit.path === 'Elation'
    const punchline = PUNCHLINE[wearer.kernel.unit.superimposition - 1]!

    if (active && SELF_ULTIMATES.has(wearer.kit.characterId)) {
      /** Basic ATKs still needed before it can trigger again. */
      let waiting = 0
      battle.timeline.bus.on('actionStarted', (action) => {
        if (action.actor !== me || action.kind !== 'ultimate' || waiting > 0) return
        waiting = BASICS_TO_RESET
        battle.elation.gainPunchline(punchline, me)
      })
      battle.timeline.bus.on('actionUsed', (action) => {
        if (action.actor === me && action.kind === 'basic' && waiting > 0) waiting -= 1
      })
    }

    return {
      attackerState: () => ({ lightConeConditionals: { elationDefPen: active } }),
    }
  },
}

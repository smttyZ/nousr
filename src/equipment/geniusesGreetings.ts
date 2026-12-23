import type { LightConeModule } from './equipment'

/**
 * Geniuses' Greetings (21051), from `node tools/gamedata/lc-text.mjs 21051`; script `--lc 21051`; Fribbels
 * `4star/GeniusesGreetings.ts`.
 * Text: "Increases the wearer's ATK by 16% (to 32%). After the wearer uses Ultimate, increases the Basic ATK DMG dealt by the wearer
 * and their memosprite by 20% (25 / 30 / 35 / 40%), lasting for 3 turn(s)."
 *
 * ATK is always on (Fribbels adds it). Fribbels' `basicDmgBoost` is on by default and reaches Basic ATK DMG of the wearer and its
 * memosprite; this module supplies it: from after the Ultimate (script: `OnAfterSkillUse`) for 3 of the wearer's turns, counted at
 * their end. Remembrance wearers only.
 *
 * IN-GAME CHECK: the countdown moment (the script names none). The script counts the memosprite's copy on its own turns; here both
 * follow the wearer's, which matters only for Basic ATK DMG a memosprite deals.
 */

export const GREETINGS_MODIFIER = 'lightcone.21051.basic_boost'

export const GeniusesGreetings: LightConeModule = {
  kind: 'lightCone',
  id: '21051',
  name: "Geniuses' Greetings",

  create(battle, wearer) {
    if (wearer.kit.path !== 'Remembrance') return {}
    const me = wearer.key
    const { bus, modifiers } = battle.timeline
    bus.on('actionUsed', ({ actor, kind }) => {
      if (actor === me && kind === 'ultimate') modifiers.apply({ id: GREETINGS_MODIFIER, target: me, source: me, duration: { turns: 3, tick: 'turnEnd' } })
    })
    return { attackerState: () => ({ lightConeConditionals: { basicDmgBoost: modifiers.has(me, GREETINGS_MODIFIER) } }) }
  },
}

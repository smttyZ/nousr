import type { SetModule } from './equipment'

/**
 * Firesmith of Lava-Forging (set 107), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 107`) and script
 * (`ability-script.mjs --set 107`).
 * Summary: 2 pieces Fire DMG +10%. 4 pieces: Skill DMG +12% (both always on, Fribbels adds them), and after the wearer's Ultimate,
 * Fire DMG +12% for the next attack.
 *
 * The Fire DMG is Fribbels' switch (default on). It goes on after the Ultimate has resolved (script `OnAfterSkillUse`) and off
 * after the wearer's next action that attacks (`OnAfterAttack`), so it prices that whole attack. A second Ultimate before any
 * other attack uses it and gets it again.
 */
const NAME = 'Firesmith of Lava-Forging'

export const FiresmithOfLavaForging: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '107',

  create(battle, wearer, pieces) {
    if (pieces !== 4) return {}
    const me = wearer.key
    let armed = false
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me) return
      if (action.enemiesHit.length > 0) armed = false
      if (action.kind === 'ultimate') armed = true
    })
    return { attackerState: () => ({ setConditionals: { [NAME]: armed } }) }
  },
}

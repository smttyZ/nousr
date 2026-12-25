import type { LightConeModule } from './equipment'

/**
 * Race to the Horizon (22008), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 22008`) and script
 * (`ability-script.mjs --lc 22008`). The Hunt. "Increases the wearer's ATK by 12% (to 24%). After the wearer uses Follow-Up ATK,
 * increases their CRIT DMG by 3% (to 5%) for 2 turn(s). This effect can stack up to 10 times."
 *
 * - Fribbels adds the ATK and prices the CRIT DMG from the slider `fuaCdStacks` (default 10), which the module sets.
 * - A stack comes after the Follow-Up (script: `OnAfterAttack` of type Insert), so it does not have it itself. One Follow-Up, one
 *   stack; each one restarts the 2 turns of all stacks, counted at the end of the wearer's turns.
 *
 * IN-GAME CHECK: do the stacks share one duration that a new stack restarts (as here), and is it counted at turn end?
 */

const MAX_STACKS = 10
const TURNS = 2

export const RaceToTheHorizon: LightConeModule = {
  kind: 'lightCone',
  id: '22008',
  name: 'Race to the Horizon',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Hunt') return {}
    const { timeline } = battle
    const { modifiers } = timeline
    const id = `lightcone.22008.cd:${me}`

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.summon !== undefined || !action.followUp || action.enemiesHit.length === 0) return
      const stacks = Math.min(MAX_STACKS, (modifiers.get(me, id)?.stacks ?? 0) + 1)
      modifiers.apply({ id, target: me, source: me, stacks, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    return { attackerState: () => ({ lightConeConditionals: { fuaCdStacks: modifiers.get(me, id)?.stacks ?? 0 } }) }
  },
}

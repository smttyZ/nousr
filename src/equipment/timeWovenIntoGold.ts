import type { LightConeModule } from './equipment'

/**
 * Time Woven Into Gold (23036), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23036`).
 * Summary (S1; S5 in brackets): the wearer's base SPD +12 (20), which Fribbels adds itself (so a member's `baseSpd` already
 * includes it). After the wearer or its memosprite attacks, the wearer gains 1 stack of "Brocade" (max 6, never lost). Each
 * stack: CRIT DMG of the wearer and memosprite +9% (15%); at max stacks each stack also gives Basic ATK DMG +9% (15%).
 *
 * Fribbels has a stack slider, `brocadeStacks`, and the switch `maxStacksBasicDmgBoost` (which it applies only at 6 stacks).
 * The module supplies the live count. Checked against the game's script for this light cone: one stack per attack, counted after
 * the attack, so the attack that earns a stack does not have it.
 *
 * An attack here is an action of the wearer or of a memosprite it owns that hit at least one enemy and is not a 'trigger'.
 * IN-GAME CHECK: a Joint ATK of the wearer and its memosprite is one attack (one stack, not two).
 */

const MAX_STACKS = 6

export const TimeWovenIntoGold: LightConeModule = {
  kind: 'lightCone',
  id: '23036',
  name: 'Time Woven Into Gold',

  create(battle, wearer) {
    const me = wearer.key
    let stacks = 0

    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me && action.owner !== me) return
      if (action.kind === 'trigger' || action.enemiesHit.length === 0) return
      stacks = Math.min(MAX_STACKS, stacks + 1)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { brocadeStacks: stacks, maxStacksBasicDmgBoost: true } }),
    }
  },
}

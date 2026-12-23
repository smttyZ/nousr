import type { LightConeModule } from './equipment'

/**
 * The Moles Welcome You (21005), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21005`) and ability script
 * (`ability-script.mjs --lc 21005`: `OnAfterAttack`, at most 3 layers, no duration).
 * Summary: when the wearer attacks enemies with its Basic ATK, Skill or Ultimate, it gains a stack of Mischievous, each +ATK.
 *
 * The stack comes after the attack, so an attack never has its own. An action that hits nobody gives none. Stacks stay for the
 * battle. Fribbels' `atkBuffStacks` (default 3) is set to the live count.
 *
 * The script and the text differ: once the wearer has one stack, the script adds the next after ANY attack (a Follow-Up too). The
 * text is followed: Basic ATK, Skill and Ultimate only.
 *
 * IN-GAME CHECK: whether a Follow-Up ATK adds a stack once the wearer has one (the script says so; built: no).
 */

const MAX_STACKS = 3

export const TheMolesWelcomeYou: LightConeModule = {
  kind: 'lightCone',
  id: '21005',
  name: 'The Moles Welcome You',

  create(battle, wearer) {
    let stacks = 0
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== wearer.key || action.enemiesHit.length === 0) return
      if (action.kind !== 'basic' && action.kind !== 'skill' && action.kind !== 'ultimate') return
      stacks = Math.min(MAX_STACKS, stacks + 1)
    })
    return { attackerState: () => ({ lightConeConditionals: { atkBuffStacks: stacks } }) }
  },
}

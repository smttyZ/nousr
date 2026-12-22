import type { SetModule, SetPieces } from './equipment'

/**
 * As Navigator Isee Sees It (set 131), from the 4.7 in-game text (`node tools/gamedata/lc-text.mjs --set 131`).
 * 2 pieces: ATK +12% (Fribbels adds it). 4 pieces: when the wearer enters combat or uses Skill, its Skill and Ultimate DMG +18%,
 * up to 3 stacks; at the start of the wearer's turn or after using its Ultimate, 1 stack is removed.
 *
 * Fribbels reads the stacks as the set conditional (0 to 3, default 1).
 *
 * "Uses Skill" is any action of kind 'skill' by the wearer, Himeko • Nova's Assist Skill included ("considered as using her
 * Skill"). The Skill that grants a stack already has it, and the Ultimate that loses one still has it (the game's
 * script, `MRelic_131_Main`: OnBeforeSkillUse for the Skill, OnAfterSkillUse for the Ultimate).
 */

const NAME = 'As Navigator Isee Sees It'
const MAX_STACKS = 3

export const AsNavigatorIseeSeesIt: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '131',

  create(battle, wearer, pieces: SetPieces) {
    if (pieces < 4) return { attackerState: () => ({ setConditionals: { [NAME]: 0 } }) }

    const me = wearer.key
    /** 1 for entering combat. */
    let stacks = 1

    battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me) stacks = Math.max(0, stacks - 1)
    })
    battle.timeline.bus.on('actionStarted', (action) => {
      if (action.actor === me && action.kind === 'skill') stacks = Math.min(MAX_STACKS, stacks + 1)
    })
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'ultimate') stacks = Math.max(0, stacks - 1)
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: stacks } }),
    }
  },
}

import type { SetModule } from './equipment'

/**
 * Ever-Glorious Magical Girl (set 129), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 129`) and its
 * script (`ability-script.mjs --set 129`). For any wearer.
 * Summary: 2 pieces CRIT DMG +16% (Fribbels adds it). 4 pieces: the Elation DMG of the wearer and its memosprites ignores
 * 10% DEF, and 1% more for every 5 Punchline allies have gained in total, up to 10 times. Fribbels has the number of times
 * as the set's menu value (0 to 10, its default 10), which this module supplies.
 *
 * The count only grows (the script adds positive changes only): consuming or losing Punchline takes nothing back, and it is
 * the team's total from the start of the battle.
 *
 * IN-GAME CHECK: whether the Punchline gained on entering battle and the 1 per Elation character after each Aha turn count.
 * Read as yes (the script reads every change of the team's Punchline, and the value it starts with).
 */

export const MAGICAL_GIRL = 'Ever-Glorious Magical Girl'
const PUNCHLINE_PER_STACK = 5
const MAX_STACKS = 10

export const EverGloriousMagicalGirl: SetModule = {
  kind: 'set',
  type: 'relic',
  name: MAGICAL_GIRL,
  setId: '129',

  create(battle, _wearer, pieces) {
    if (pieces < 4) return {}
    let gained = 0
    battle.timeline.bus.on('punchlineChanged', ({ before, after }) => {
      if (after > before) gained += after - before
    })
    // The allowance is for float noise in Punchline added up from fractions.
    const stacks = () => Math.min(MAX_STACKS, Math.floor((gained + 1e-9) / PUNCHLINE_PER_STACK))
    return {
      attackerState: () => ({ setConditionals: { [MAGICAL_GIRL]: stacks() } }),
    }
  },
}

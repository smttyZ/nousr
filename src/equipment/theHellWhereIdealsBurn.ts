import type { LightConeModule } from './equipment'

/**
 * The Hell Where Ideals Burn (23046), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23046`) and script
 * (`ability-script.mjs --lc 23046`). CRIT Rate +16% to 32% is always on (Fribbels adds it).
 *
 * - "When entering combat, if the allies' Skill Points limit is 6 or higher, ATK +40% to 80%": Fribbels `spAtkBuff`
 *   (default on). The limit is read once, the first time the wearer is priced: by then every kit has raised it (the script
 *   reads it at `OnEnterBattle`, priority -80, on the first wave).
 * - "After each use of the wearer's Skill, ATK +10% to 20%, up to 4": Fribbels `atkBuffStacks` (default 4). The script
 *   adds the stack in `OnAfterSkillUse`, so a Skill never gets its own. No duration.
 */

const LIMIT_NEEDED = 6
const MAX_STACKS = 4

export const TheHellWhereIdealsBurn: LightConeModule = {
  kind: 'lightCone',
  id: '23046',
  name: 'The Hell Where Ideals Burn',

  create(battle, wearer) {
    const me = wearer.key
    let stacks = 0
    let qualifies: boolean | undefined

    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'skill') stacks = Math.min(MAX_STACKS, stacks + 1)
    })

    return {
      attackerState: () => {
        qualifies ??= battle.maxSkillPoints >= LIMIT_NEEDED
        return { lightConeConditionals: { spAtkBuff: qualifies, atkBuffStacks: stacks } }
      },
    }
  },
}

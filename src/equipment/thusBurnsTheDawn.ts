import type { LightConeModule } from './equipment'

/**
 * Thus Burns the Dawn (23044), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23044`). Ability script:
 * `ability-script.mjs --lc 23044`.
 * Summary: base SPD +12 to +20 and 18% to 36% DEF ignore (always on). After the wearer uses its Ultimate it gains
 * "Blazing Sun", removed at the start of its turn; while held, DMG +60% to +132%.
 *
 * Fribbels gives both conditionals (`defPen`, `dmgBuff`); this module only says when Blazing Sun is up. The script gains
 * it on OnAfterSkillUse of the Ultimate (so the Ultimate's own hits do not get it) and removes it on OnPhase1, the start of
 * the wearer's turn.
 *
 * IN-GAME CHECK: whether an extra turn is a "turn" that removes Blazing Sun. Read as no, which keeps it for all of
 * Khaslana's turns (Phainon does not enter his own turn while transformed).
 */
export const ThusBurnsTheDawn: LightConeModule = {
  kind: 'lightCone',
  id: '23044',
  name: 'Thus Burns the Dawn',

  create(battle, wearer) {
    const me = wearer.key
    let blazingSun = false

    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'ultimate') blazingSun = true
    })
    battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me && !turn.extra) blazingSun = false
    })

    return {
      attackerState: () => ({ lightConeConditionals: { defPen: true, dmgBuff: blazingSun } }),
    }
  },
}

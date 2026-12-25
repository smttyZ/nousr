import type { LightConeModule } from './equipment'

/**
 * Baptism of Pure Thought (23020), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23020`) and script
 * (`ability-script.mjs --lc 23020`: MEquip_23020_Main and MEquip_23020_Sub).
 * Summary: CRIT DMG (always on, Fribbels adds it), and +8% to +12% CRIT DMG per debuff on the target, up to 3. When the
 * wearer uses its Ultimate to attack: "Disputation" for 2 turns, DMG +36% to +60% and Follow-Up ATKs ignore 24% to 40% DEF.
 *
 * How it is modelled:
 * - Fribbels' `debuffCdStacks` (default 3, always full) is the target's debuff count, capped at 3, read per enemy.
 * - Fribbels' `postUltBuff` (default on) is on while the wearer has Disputation. It starts when the wearer's Ultimate starts,
 *   so the Ultimate itself has it (script: OnBeforeAttack adds the DMG to that attack). Every Hunt Ultimate attacks.
 * - 2 turns, counted at the end of the wearer's turns; the turn it was applied in does not count.
 *
 * IN-GAME CHECK: that the 2 turns count down at turn end.
 */

const MAX_STACKS = 3
const DISPUTATION_TURNS = 2

export const DISPUTATION = 'lightcone.23020.disputation'

export const BaptismOfPureThought: LightConeModule = {
  kind: 'lightCone',
  id: '23020',
  name: 'Baptism of Pure Thought',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const id = `${DISPUTATION}:${me}`

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: DISPUTATION_TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: (enemy) => ({
        lightConeConditionals: {
          debuffCdStacks: Math.min(MAX_STACKS, battle.debuffCount(enemy)),
          postUltBuff: timeline.modifiers.has(me, id),
        },
      }),
    }
  },
}

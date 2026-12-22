import type { LightConeModule } from './equipment'

/**
 * On the Fall of an Aeon (24000), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 24000`) and script
 * (`ability-script.mjs --lc 24000`).
 * "When the wearer attacks, increases their ATK by 8% (S1) in this battle, up to 4 stacks. After the wearer breaks an enemy's
 * Weakness, increases DMG dealt by 12%, lasting for 2 turns." Fribbels: `atkBoostStacks` and `weaknessBreakDmgBuff`.
 *
 * - The attack that gives a stack already has it (script: OnBeforeAttack). While the wearer's own action is in progress the module
 *   sends one stack more, and counts it when the action turns out to have attacked. One action is one stack.
 * - The DMG buff starts at the break (OnTriggerBreak), so hits after the breaking one have it, and lasts 2 turns of the wearer's,
 *   counted at turn end (a break during the wearer's own turn does not count that turn).
 *
 * IN-GAME CHECK: the countdown moment of the DMG buff (the script names none).
 */

const DMG_BUFF = 'lightcone.24000.dmg'
const MAX_STACKS = 4
const DMG_TURNS = 2

export const OnTheFallOfAnAeon: LightConeModule = {
  kind: 'lightCone',
  id: '24000',
  name: 'On the Fall of an Aeon',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const id = `${DMG_BUFF}:${me}`
    let stacks = 0
    /** The serials of the wearer's actions in progress. */
    const acting = new Set<number>()

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      const serial = battle.actionSerialInProgress
      if (actor === me && kind !== 'trigger' && serial !== undefined) acting.add(serial)
    })
    timeline.bus.on('actionUsed', (action) => {
      if (!acting.delete(action.serial)) return
      if (action.enemiesHit.length > 0) stacks = Math.min(MAX_STACKS, stacks + 1)
    })
    timeline.bus.on('weaknessBroken', ({ attacker }) => {
      if (attacker === me) timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: DMG_TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({
        lightConeConditionals: {
          atkBoostStacks: Math.min(MAX_STACKS, stacks + (acting.size > 0 ? 1 : 0)),
          weaknessBreakDmgBuff: timeline.modifiers.has(me, id),
        },
      }),
    }
  },
}

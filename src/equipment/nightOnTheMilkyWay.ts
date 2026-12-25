import type { LightConeModule } from './equipment'

/**
 * Night on the Milky Way (23000), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23000`) and the script
 * (`ability-script.mjs --lc 23000`).
 * Summary: for every enemy on the field, the wearer's ATK +9% (10.5 to 15%), up to 5 stacks. When an enemy is Weakness
 * Broken, the wearer's DMG +30% (35 to 50%) for 1 turn.
 *
 * Fribbels' `enemyCountAtkBuff` stays on: it counts the battle's enemies, which never die. `enemyWeaknessBreakDmgBuff` is on only
 * while the 1-turn buff is up. Any enemy's break starts it, whoever broke it (`OnListenBreak`), and a new break refreshes it.
 * It counts down at the end of the wearer's turn, and a break during the wearer's own turn does not count that turn (the
 * script gives it no `LifeStepImmediately`). A wearer of another Path gets nothing.
 */
export const NightOnTheMilkyWay: LightConeModule = {
  kind: 'lightCone',
  id: '23000',
  name: 'Night on the Milky Way',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Erudition') return {}
    const me = wearer.key
    const { timeline } = battle
    const id = `lightcone.23000.break:${me}`

    timeline.bus.on('weaknessBroken', () => {
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({
        lightConeConditionals: { enemyCountAtkBuff: true, enemyWeaknessBreakDmgBuff: timeline.modifiers.has(me, id) },
      }),
    }
  },
}

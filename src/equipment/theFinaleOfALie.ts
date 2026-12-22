import type { LightConeModule } from './equipment'

/**
 * The Finale of a Lie (23056), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23056`). CRIT Rate is a stat
 * bonus Fribbels adds. At the start of battle, and for every 4 Follow-Up ATKs the wearer uses, the wearer gains "Umbra
 * Devourer" for 3 turns: ATK +40% for the wearer and enemies take +20% DMG (superimposition 1). Fribbels has both behind one
 * switch, `umbraDevourerBuff` (as the attacker: ATK and the vulnerability; as a teammate: the vulnerability).
 *
 * - The count is the wearer's own `followUp` actions (one action is one Follow-Up ATK, however many hits it has). The 4th
 *   already has the buff (the game's script, `MEquip_23056_Main`: OnBeforeAttack). A memosprite's Follow-Up is not the wearer's.
 * - The 3 turns count at the end of the wearer's turns; a turn in which it was gained does not count.
 * - "Effects of the same type cannot stack": the enemies take the DMG increase once. For an attacker who holds the buff
 *   itself, no teammate's copy is switched on; otherwise the first wearer in party order that holds it gives it.
 *
 * IN-GAME CHECK: whether a refresh while it is up restarts the 3 turns (read as yes).
 */

const UMBRA = 'lightcone.23056.umbra_devourer'
const PER_GRANT = 4
const TURNS = 3

export const TheFinaleOfALie: LightConeModule = {
  kind: 'lightCone',
  id: '23056',
  name: 'The Finale of a Lie',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    let followUps = 0

    const grant = () => timeline.modifiers.apply({ id: UMBRA, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    grant()

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'followUp') return
      followUps += 1
      if (followUps < PER_GRANT) return
      followUps = 0
      grant()
    })

    const holds = (key: string) => timeline.modifiers.has(key, UMBRA)

    return {
      attackerState: () => ({ lightConeConditionals: { umbraDevourerBuff: holds(me) } }),
      teammateState: (attacker) => {
        // Every member that holds the modifier wears this light cone: only this module applies it.
        const earlier = battle.members.some((m) => m.index < wearer.index && m !== attacker && holds(m.key))
        return { lightConeConditionals: { umbraDevourerBuff: holds(me) && !holds(attacker.key) && !earlier } }
      },
    }
  },
}

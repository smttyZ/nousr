import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { isDefDownState } from './defDownStates'
import type { SetModule } from './equipment'

/**
 * Divine-Querying Master Smith (set 132), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 132`).
 * Summary: 2 pieces, Max HP +12%. 4 pieces: CRIT DMG against enemies in a DEF reduction state +28%. After the wearer inflicts a
 * DEF reduction on an enemy, all allies gain "Comburent" for 2 turns (+15% DMG, does not stack). It can trigger again after the
 * wearer uses an attack.
 *
 * - 2 pieces: Fribbels adds the Max HP itself. Nothing is supplied.
 * - 4 pieces: Fribbels' conditional is one menu per request: 0 off, 1 CRIT DMG, 2 CRIT DMG and the team's DMG. The wearer's
 *   request gets 2 against a DEF-reduced enemy while the wearer has Comburent, 1 against a DEF-reduced enemy without it, else 0.
 *   A teammate with Comburent gets the team flag (+15% DMG). Which debuffs reduce DEF: `defDownStates.ts`.
 * - Comburent counts down on each ally's own turn end (a turn it was applied in is not counted). Characters only: a memosprite's
 *   attack is priced on its owner, so it reads the owner's Comburent.
 *
 * NOT MODELLED: the wearer's Comburent against an enemy with NO DEF reduction. Fribbels' menu has no "DMG without CRIT DMG"
 * value, so the wearer loses the 15% there (teammates do not).
 * IN-GAME CHECK: which turn phase counts Comburent's 2 turns, and whether a refresh in the holder's own turn counts it.
 */

export const COMBURENT = 'set.132.comburent'
const NAME = 'Divine-Querying Master Smith'
const TURNS = 2

export const DivineQueryingMasterSmith: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '132',

  create(battle, wearer, pieces) {
    if (pieces !== 4) return {}
    const me = wearer.key
    const { timeline } = battle
    const comburent = `${COMBURENT}:${me}`
    let armed = true

    timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (!armed || modifier.source !== me || !battle.enemies.has(modifier.target) || !isDefDownState(modifier)) return
      armed = false
      for (const ally of battle.members) {
        if (battle.party.get(ally.key).downed) continue
        timeline.modifiers.apply({ id: comburent, target: ally.key, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.enemiesHit.length > 0) armed = true
    })

    const reduced = (enemy: UnitId) => timeline.modifiers.on(enemy).some((m) => isDefDownState(m) && certain(battle.presence(enemy, m.id)))

    return {
      attackerState: (enemy) => ({
        setConditionals: { [NAME]: !reduced(enemy) ? 0 : timeline.modifiers.has(me, comburent) ? 2 : 1 },
      }),
      teammateState: (attacker) => (timeline.modifiers.has(attacker.key, comburent) ? { teamRelicSet: NAME } : {}),
    }
  },
}

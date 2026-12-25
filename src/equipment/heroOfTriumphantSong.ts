import type { UnitId } from '../engine/events'
import type { EquipmentInstance, SetModule, SetPieces } from './equipment'

/**
 * Hero of Triumphant Song (set 123), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 123`).
 * Summary: 2 pieces: ATK +12%. 4 pieces: while the wearer's memosprite is on the field, the wearer's SPD +6%. When the
 * wearer's memosprite attacks, the wearer's and memosprite's CRIT DMG +30% for 2 turns.
 *
 * - ATK +12%: always on, Fribbels adds it itself.
 * - Fribbels has ONE switch, `setConditionals['Hero of Triumphant Song']`, for both 4-piece parts (its SPD +6% on the wearer and
 *   the CRIT DMG +30% on the wearer and memosprite). The CRIT DMG has a duration, so the switch follows the CRIT DMG buff.
 * - SPD +6% is also a timeline modifier on the wearer while a memosprite of it is on the field, so the action order has it
 *   from the moment of the summon. The kernel's SPD (which ATK conversions read) follows the switch; a kit whose numbers depend
 *   on SPD (Aglaea) corrects the kernel to the timeline's SPD.
 * - CRIT DMG: applied as the memosprite's attack starts, so that attack has it (the game's script does it before the attack),
 *   to the wearer and to the memosprite, each counted down at the end of its own turns, the turn it is given in not counted.
 *   The pricing of a memosprite's turn reads the memosprite's copy; any other pricing reads the wearer's.
 *
 * Which actions are "the memosprite attacks": the module cannot see whether an action hits before it resolves, so it accepts only
 * wearers whose memosprite actions are all attacks (Aglaea 1402, Hyacine 1409, Evernight 1413) plus any wearer action named
 * `JOINT_ATTACK`. Any other wearer is refused at 4 pieces (Cyrene's and Robin's memosprites have actions that are not attacks;
 * Castorice's Boneclaw Joint ATK is not named as one).
 *
 * IN-GAME CHECK: "2 turns" counts at the end of each holder's turns, not counting the turn it was given in.
 * IN-GAME CHECK: a Joint ATK counts as the memosprite attacking.
 */

/** The action name a kit gives an attack its wearer makes together with its memosprite. */
export const JOINT_ATTACK = 'joint_attack'

const NAME = 'Hero of Triumphant Song'
const SUPPORTED = new Set(['1402', '1409', '1413'])
const SPD_PCT = 0.06
const CD_TURNS = 2

export const HeroOfTriumphantSong: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '123',

  create(battle, wearer, pieces: SetPieces): EquipmentInstance {
    if (pieces < 4) return { attackerState: () => ({ setConditionals: { [NAME]: false } }) }

    const character = wearer.kernel.unit.characterId.replace(/b\d+$/, '')
    if (!SUPPORTED.has(character)) {
      throw new Error(
        `${NAME} on ${wearer.key} (${wearer.kernel.unit.characterId}): NOT MODELLED: the module cannot tell this character's memosprite ` +
          `attacks apart from its other actions (supported: ${[...SUPPORTED].join(', ')})`,
      )
    }

    const me = wearer.key
    const { timeline } = battle
    const spdId = `set.123.spd:${me}`
    const cdId = `set.123.cd:${me}`

    timeline.bus.on('memospriteAdded', (e) => {
      if (e.owner !== me) return
      timeline.modifiers.apply({ id: spdId, target: me, source: me, spdPct: SPD_PCT })
    })
    timeline.bus.on('memospriteRemoved', (e) => {
      if (e.owner !== me || battle.memospritesOf(me).length > 0) return
      if (timeline.has(me)) timeline.modifiers.remove(me, spdId)
    })

    timeline.bus.on('actionStarted', (action) => {
      const byMemosprite = action.owner === me && action.kind !== 'trigger'
      const joint = action.actor === me && action.action === JOINT_ATTACK
      if (!byMemosprite && !joint) return
      const memosprites: UnitId[] = battle.memospritesOf(me)
      if (memosprites.length === 0) return
      for (const unit of [me, ...memosprites]) {
        timeline.modifiers.apply({ id: cdId, target: unit, source: me, duration: { turns: CD_TURNS, tick: 'turnEnd' } })
      }
    })

    /** Whether the CRIT DMG buff is on the unit whose turn it is (the wearer's own copy for anything outside a memosprite's turn). */
    const holds = (): boolean => {
      const acting = timeline.activeTurn?.unit
      const unit = acting !== undefined && battle.isMemosprite(acting) && battle.ownerOf(acting) === me ? acting : me
      return timeline.modifiers.has(unit, cdId)
    }

    return { attackerState: () => ({ setConditionals: { [NAME]: holds() } }) }
  },
}

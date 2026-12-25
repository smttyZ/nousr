import type { Battle } from '../battle/battle'
import type { LightConeModule } from './equipment'

/**
 * Dazzled by a Flowery World (23053), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23053`) and its script
 * (`ability-script.mjs --lc 23053`). CRIT DMG +48% to 80% is always on (Fribbels adds it).
 *
 * - Skill Point limit: +1 per Elation character on the team, up to +3 (`raiseMaxSkillPoints` under one key, so two wearers do not
 *   stack), while a wearer is on the field.
 * - Every Skill Point the wearer consumes adds a stack (up to 4) that lets her Elation DMG ignore 5% (6, 7, 8, 9%) DEF. Neither the
 *   text nor the script gives the stacks a duration: they stay.
 * - 4 or more points consumed in one turn give "Stream Promo": all allies' Elation +20% (24, 28, 32, 36%). The script counts from the
 *   start of any unit's turn (`OnListenTurnPhase1Begin`) and gives the state no duration, so it stays while the wearer is on the field.
 *   IN-GAME CHECK: that Stream Promo and the DEF stacks never run out.
 * - "Consumed" is `skillPointsChanged` with a negative amount by the wearer, Sparxie's Thrill included.
 * - Two wearers: one Stream Promo ("Light Cone effects of the same type cannot stack"), sent by the first wearer who has it.
 */

export const KEY = 'lightcone.23053'
const MAX_STACKS = 4
const PROMO_AT = 4
const MAX_RAISE = 3

interface Wearer { key: string, promo: boolean }

const wearers = new WeakMap<Battle, Wearer[]>()

export const DazzledByAFloweryWorld: LightConeModule = {
  kind: 'lightCone',
  id: '23053',
  name: 'Dazzled by a Flowery World',

  create(battle, wearer) {
    const me = wearer.key
    const all = wearers.get(battle) ?? []
    const mine: Wearer = { key: me, promo: false }
    all.push(mine)
    wearers.set(battle, all)

    const elationCharacters = battle.members.filter((m) => m.kit.path === 'Elation').length
    const raise = () => {
      const present = all.some((w) => !battle.party.get(w.key).downed)
      battle.raiseMaxSkillPoints(KEY, present ? Math.min(MAX_RAISE, elationCharacters) : 0)
    }
    raise()

    let stacks = 0
    let thisTurn = 0
    battle.timeline.bus.on('turnStart', () => (thisTurn = 0))
    battle.timeline.bus.on('skillPointsChanged', (change) => {
      if (change.by !== me || !(change.amount < 0)) return
      const consumed = -change.amount
      stacks = Math.min(MAX_STACKS, stacks + consumed)
      thisTurn += consumed
      if (thisTurn >= PROMO_AT - 1e-9) mine.promo = true
    })
    battle.timeline.bus.on('unitDowned', raise)

    /** Whether this wearer is the one whose Stream Promo counts. */
    const sends = () => all.find((w) => w.promo && !battle.party.get(w.key).downed) === mine

    return {
      attackerState: () => ({ lightConeConditionals: { spConsumedStacks: stacks, elationBuff: sends() } }),
      teammateState: () => ({ lightConeConditionals: { elationBuff: sends() } }),
    }
  },
}

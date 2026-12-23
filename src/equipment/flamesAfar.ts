import { attackedChance } from './attackedChance'
import type { LightConeModule } from './equipment'

/**
 * Flames Afar (21038), from `node tools/gamedata/lc-text.mjs 21038`; script `--lc 21038`; Fribbels `4star/FlamesAfar.ts`.
 * Text: "When the wearer's cumulative HP loss during one attack exceeds 25% of their Max HP, or if the amount of their own HP
 * consumed at one time is greater than 25% of their Max HP, immediately heals the wearer for 15% of their Max HP, and at the same
 * time, increases the DMG they deal by 25% (31.25 / 37.5 / 43.75 / 50%) for 2 turn(s). This effect can only be triggered once every
 * 3 turn(s)."
 *
 * - An enemy attack is priced as expected shares, so its loss is read as "given the wearer was attacked": the HP lost divided by the
 *   chance of being attacked (`attackedChance`), and the effect then triggers with that chance. Shields count (it is HP lost).
 * - HP consumed counts one consumption at a time (script: `OnHPChange`, not from damage).
 * - The heal is the wearer's own, so its Outgoing Healing Boost applies.
 * - The DMG and the 3-turn lock are counted on the wearer's turns, at their end, the turn of the trigger not counted. The DMG is up
 *   while 2 or more of the 3 turns are left. Kept as a chance for each number of turns left, injected at its expected value;
 *   Fribbels' `dmgBuff` (on by default) is off.
 * - Destruction wearers only.
 *
 * IN-GAME CHECK: both countdowns at the end of the wearer's turn (the script names none).
 */

const DMG = [0.25, 0.3125, 0.375, 0.4375, 0.5] as const
const HEAL = 0.15
const THRESHOLD = 0.25

export const FlamesAfar: LightConeModule = {
  kind: 'lightCone',
  id: '21038',
  name: 'Flames Afar',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Destruction') return {}
    const me = wearer.key
    const { party } = battle
    const { bus } = battle.timeline
    const level = wearer.kernel.unit.superimposition
    const dmg = DMG[level - 1]
    if (dmg === undefined) throw new Error(`Flames Afar: superimposition must be 1 to 5, got ${level}`)

    /** `left[k]`: the chance of k turns of the lock left (0: ready). `fresh`: triggered in the turn in progress, 3 left. */
    let left = [1, 0, 0, 0]
    let fresh = 0
    let inTurn = false
    /** HP the wearer lost to the enemy attack in progress. */
    let lost = 0

    const trigger = (chance: number) => {
      const p = chance * left[0]!
      if (!(p > 0) || party.get(me).downed) return
      left[0]! -= p
      if (inTurn) fresh += p
      else left[3]! += p
      const { maxHp } = party.get(me)
      party.heal(me, p * HEAL * maxHp * (1 + battle.combatStats(me).OHB), me)
    }

    bus.on('turnStart', ({ unit }) => {
      if (unit === me) inTurn = true
    })
    bus.on('turnEnd', ({ unit }) => {
      if (unit !== me) return
      inTurn = false
      left = [left[0]! + left[1]!, left[2]!, left[3]!, fresh]
      fresh = 0
    })
    bus.on('hpLost', ({ unit, amount, cause }) => {
      if (unit !== me) return
      if (cause === 'damage') lost += amount
      else if (amount > THRESHOLD * party.get(me).maxHp) trigger(1)
    })
    bus.on('allyHit', (hit) => {
      if (hit.unit !== me) return
      const taken = lost
      lost = 0
      const p = attackedChance(battle, hit)
      if (p > 0 && taken / p > THRESHOLD * party.get(me).maxHp) trigger(p)
    })

    return {
      attackerState: () => {
        const up = left[2]! + left[3]! + fresh
        return {
          lightConeConditionals: { dmgBuff: false },
          ...(up > 1e-9 && { injectedBuffs: [{ stat: 'DMG_PERCENT', value: up * dmg, target: 'self', label: 'Flames Afar' }] }),
        }
      },
    }
  },
}

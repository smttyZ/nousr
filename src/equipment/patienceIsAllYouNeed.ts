import { certain } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { LightConeModule } from './equipment'

/**
 * Patience Is All You Need (23006), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23006`) and its script
 * (`ability-script.mjs --lc 23006`). Fribbels: `PatienceIsAllYouNeed.ts`. Nihility wearers only (the light cone's path).
 * Values are superimposition 1 to 5.
 *
 * - DMG +24% to 40%: always on, Fribbels adds it.
 * - After every attack of the wearer, SPD +4.8% to 8%, at most 3 stacks, no duration (script: `OnAfterAttack`). The module
 *   puts the SPD on the timeline and tells Fribbels the stacks (`spdStacks`, its default is 3). One stack per action.
 * - A hit on an enemy not afflicted by Erode gives it Erode (100% base chance) for 1 turn, after that hit (script:
 *   `OnAfterHit`). Erode is a debuff and a Lightning DoT that counts as Shock, of 60% to 100% ATK at the enemy's turn start.
 *
 * The kernel can price a DoT only as the wearer's own 'DOT' ability, in the wearer's element, so a Nihility wearer who is not
 * Lightning is refused: there is no way to price Erode as Lightning for them.
 *
 * Erode counts down at the start of the enemy's turn, after dealing (script: `ModifierPhase1End`).
 */

export const ERODE = 'lightcone.23006.erode'

const SPD = [0.048, 0.056, 0.064, 0.072, 0.08]
const ERODE_DOT = [0.6, 0.7, 0.8, 0.9, 1]
const MAX_STACKS = 3

export const PatienceIsAllYouNeed: LightConeModule = {
  kind: 'lightCone',
  id: '23006',
  name: 'Patience Is All You Need',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    if (!Number.isInteger(level) || level < 1 || level > 5) {
      throw new Error(`Patience Is All You Need: superimposition must be 1 to 5, got ${level}`)
    }
    if (wearer.kit.path !== 'Nihility') return { attackerState: () => ({ lightConeConditionals: { spdStacks: 0 } }) }
    if (wearer.kit.element !== 'Lightning') {
      throw new Error(`Patience Is All You Need: Erode's Lightning DoT cannot be priced for a ${wearer.kit.element} wearer yet`)
    }

    const { timeline } = battle
    const erode = `${ERODE}:${me}`
    const speed = `lightcone.23006.speed:${me}`
    let stacks = 0
    let counted: number | undefined

    battle.dots.define(erode, { types: ['shock'], deal: kernelDot(battle, me, erode, () => ERODE_DOT[level - 1]!) })

    timeline.bus.on('damageDealt', (hit) => {
      if (hit.attacker !== me || hit.kind !== undefined || !(hit.chance > 0)) return
      if (hit.ability === 'DOT' || hit.ability === 'BREAK' || hit.ability === 'EXTRA') return
      const already = battle.presence(hit.enemy, erode)
      if (certain(already)) return
      battle.applyRandomDebuff(
        [{ id: erode, target: hit.enemy, source: me, duration: { turns: 1, tick: 'turnStart' } }],
        (1 - already) * hit.chance,
        hit.chance,
      )
    })

    timeline.bus.on('attackResolved', (attack) => {
      const serial = battle.actionSerialInProgress
      if (attack.attacker !== me || serial === undefined || serial === counted) return
      if (attack.ability === 'DOT' || attack.ability === 'BREAK' || attack.ability === 'EXTRA') return
      if (attack.parts.every((p) => p.additional === true)) return
      counted = serial
      stacks = Math.min(MAX_STACKS, stacks + 1)
      timeline.modifiers.apply({ id: speed, target: me, source: me, spdPct: SPD[level - 1]! * stacks, stacks })
    })

    return { attackerState: () => ({ lightConeConditionals: { spdStacks: stacks } }) }
  },
}

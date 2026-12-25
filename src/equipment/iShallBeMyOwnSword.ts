import type { UnitId } from '../engine/events'
import { attackedChance } from './attackedChance'
import type { LightConeModule } from './equipment'

/**
 * I Shall Be My Own Sword (23014), from the in-game text (`node tools/gamedata/lc-text.mjs 23014`); script `--lc 23014`.
 * Summary: CRIT DMG (always on, Fribbels adds it). When a teammate is attacked or loses HP the wearer gains 1 Eclipse (max 3);
 * each gives the next attack DMG +14% to +24%, and at 3 it also ignores 12% to 20% DEF. Removed after the wearer attacks.
 *
 * Reading (script): each teammate, memosprites included, gives a stack for HP it loses that is not damage (spent HP, whoever
 * spends it), and for each enemy attack on it, shielded or not. A hit is a chance for a single-target attack, so the stacks are a
 * distribution over 0 to 3: the kernel gets the mean for the DMG and the chance of 3 stacks for the DEF ignore (injected; Fribbels
 * ignores DEF only at exactly 3).
 *
 * IN-GAME CHECK: whether damage Fu Xuan's Matrix moves onto a teammate counts as that teammate losing HP. Read as no.
 */

const DMG = [0.14, 0.165, 0.19, 0.215, 0.24]
const DEF_PEN = [0.12, 0.14, 0.16, 0.18, 0.2]
const MAX_STACKS = 3

export const IShallBeMyOwnSword: LightConeModule = {
  kind: 'lightCone',
  id: '23014',
  name: 'I Shall Be My Own Sword',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, enemies } = battle
    const s = wearer.kernel.unit.superimposition - 1
    if (DMG[s] === undefined) throw new Error(`I Shall Be My Own Sword: superimposition must be 1 to 5, got ${s + 1}`)
    if (wearer.kit.path !== 'Destruction') {
      return { attackerState: () => ({ lightConeConditionals: { eclipseStacks: 0, maxStackDefPen: false } }) }
    }
    /** The chance of holding 0 to 3 stacks. */
    let dist = [1, 0, 0, 0]
    const mean = () => dist.reduce((sum, p, n) => sum + p * n, 0)

    const gain = (p: number) => {
      if (!(p > 0)) return
      const next = [0, 0, 0, 0]
      dist.forEach((q, n) => {
        const up = Math.min(MAX_STACKS, n + 1)
        next[n]! += q * (1 - p)
        next[up]! += q * p
      })
      dist = next
    }
    const teammate = (unit: UnitId) => unit !== me && !enemies.has(unit)

    timeline.bus.on('allyHit', (hit) => {
      if (teammate(hit.unit)) gain(attackedChance(battle, hit))
    })
    timeline.bus.on('hpLost', ({ unit, cause }) => {
      if (cause === 'consume' && teammate(unit)) gain(1)
    })
    // Before anything that reacts to the attack (a follow-up of the wearer's own).
    timeline.bus.on('actionUsed', (action) => {
      if ((action.owner ?? action.actor) === me && action.enemiesHit.length > 0) dist = [1, 0, 0, 0]
    }, { priority: 100 })

    return {
      attackerState: () => {
        const pen = dist[MAX_STACKS]! * DEF_PEN[s]!
        return {
          lightConeConditionals: { eclipseStacks: Math.min(MAX_STACKS, mean()), maxStackDefPen: false },
          ...(pen > 0 && { injectedBuffs: [{ stat: 'DEF_PEN', value: pen, target: 'self', label: 'I Shall Be My Own Sword' }] }),
        }
      },
    }
  },
}

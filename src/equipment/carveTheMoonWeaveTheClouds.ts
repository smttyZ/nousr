import type { Battle } from '../battle/battle'
import type { InjectedBuff } from '../kernel/types'
import type { LightConeModule } from './equipment'

/**
 * Carve the Moon, Weave the Clouds (21032), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21032`), the script
 * (`Ability21032`) and Fribbels' conditionals. Harmony wearers only (the light cone's path).
 *
 * At the start of battle and each time the wearer's turn begins, one of three team effects is drawn, never the last one again:
 * all allies' ATK, CRIT DMG, or Energy Regeneration Rate (S1 to S5: 10-20%, 12-24%, 6-12%). The draw starts even (the script:
 * 1/3 each) and moves to one of the other two with 1/2 each, so before any observation each effect is up with probability exactly
 * 1/3 at every moment. Expected value: all allies always have a third of each. Fribbels' three switches stay off (its Energy
 * default is on), and the thirds are injected; the Energy third is added to every ally's rate on the field. The wearer's knockdown
 * removes it. "Effects of the same type cannot be stacked": two wearers draw on their own, and each type counts once, at the higher
 * superimposition that drew it (the earlier wearer at a tie). So the wearer ranked first supplies 1/3 of its values and the next
 * one 1/3 of the remaining 2/3 (two S1 wearers: 5/9 of each effect in expectation, not 1/3).
 *
 * NOT MODELLED: the spread around the mean (a real run has one effect at a time, which matters at an Energy breakpoint).
 */

const ATK = [0.10, 0.125, 0.15, 0.175, 0.20]
const CRIT_DMG = [0.12, 0.15, 0.18, 0.21, 0.24]
const ERR = [0.06, 0.075, 0.09, 0.105, 0.12]
const SHARE = 1 / 3

const OFF = { atkBuffActive: false, cdBuffActive: false, errBuffActive: false }

const wearers = new WeakMap<Battle, { key: string, level: number, refresh: () => void }[]>()

export const CarveTheMoonWeaveTheClouds: LightConeModule = {
  kind: 'lightCone',
  id: '21032',
  name: 'Carve the Moon, Weave the Clouds',

  create(battle, wearer) {
    const me = wearer.key
    const { party, timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (ATK[level - 1] === undefined) throw new Error(`Carve the Moon, Weave the Clouds: superimposition must be 1 to 5, got ${level}`)
    const off = { attackerState: () => ({ lightConeConditionals: OFF }), teammateState: () => ({ lightConeConditionals: OFF }) }
    if (wearer.kit.path !== 'Harmony') return off

    const list = wearers.get(battle) ?? []
    wearers.set(battle, list)
    /** The part of this wearer's values that is up in expectation: its draw, where no wearer ranked above drew the same. */
    const share = (): number => {
      // Stable: a tie in level keeps the earlier wearer first.
      const standing = list.filter((w) => !party.get(w.key).downed).sort((a, b) => b.level - a.level)
      const rank = standing.findIndex((w) => w.key === me)
      return rank < 0 ? 0 : SHARE * (1 - SHARE) ** rank
    }

    /** Each ally's share of Energy Regeneration Rate this wearer has added. */
    const added = new Map<string, number>()
    const refreshErr = () => {
      const value = ERR[level - 1]! * share()
      for (const m of battle.members) {
        const before = added.get(m.key) ?? 0
        if (before === value) continue
        added.set(m.key, value)
        party.setStats(m.key, { energyRegen: party.get(m.key).energyRegen - before + value })
      }
    }
    // A new wearer can outrank an earlier one, so all of them refresh.
    list.push({ key: me, level, refresh: refreshErr })
    for (const w of list) w.refresh()
    // Every wearer refreshes, so the next in line takes over when one is knocked down.
    timeline.bus.on('unitDowned', () => refreshErr())

    const buffs = (target: 'self' | 'team'): InjectedBuff[] => {
      const up = share()
      return up > 0
        ? [
            { stat: 'ATK_PERCENT', value: ATK[level - 1]! * up, target, label: 'Carve the Moon ATK' },
            { stat: 'CRIT_DMG', value: CRIT_DMG[level - 1]! * up, target, label: 'Carve the Moon CRIT DMG' },
          ]
        : []
    }

    return {
      attackerState: () => ({ lightConeConditionals: OFF, injectedBuffs: buffs('self') }),
      teammateState: () => ({ lightConeConditionals: OFF, injectedBuffs: buffs('team') }),
    }
  },
}

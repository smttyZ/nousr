import { certain, type HitPart } from '../battle/battle'
import { probabilityAtLeastEnemiesHit } from '../battle/hitProbability'
import type { LightConeModule } from './equipment'

/**
 * The Day The Cosmos Fell (21040), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21040`) and script
 * (`ability-script.mjs --lc 21040`). Erudition. "Increases the wearer's ATK by 16% (to 24%). When the wearer uses an attack and at
 * least 2 attacked enemies have the corresponding Weakness, the wearer's CRIT DMG increases by 20% (to 40%), lasting for 2 turn(s)."
 *
 * - Fribbels adds the ATK and prices the CRIT DMG (switch `cdBuffActive`, on by default), which the module sets.
 * - "Corresponding" is the wearer's own element (script). The CRIT DMG comes after the attack (`OnAfterAttack`), so that attack
 *   does not have it, and lasts 2 of the wearer's turns, counted at their end.
 * - The engine has one Weakness list for every enemy, so it is a matter of the wearer's element being on it and 2 or more enemies
 *   being hit. A random-target attack hits 2 or more with some probability: the buff is present with that chance.
 *
 * NOT MODELLED: Weaknesses implanted during the battle.
 */

const TURNS = 2
const NEGLIGIBLE = 1e-12

export const TheDayTheCosmosFell: LightConeModule = {
  kind: 'lightCone',
  id: '21040',
  name: 'The Day The Cosmos Fell',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Erudition') return {}
    const { timeline } = battle
    const { modifiers } = timeline
    const id = `lightcone.21040.cd:${me}`
    let attacks: HitPart[][] = []
    let field: { enemies: readonly string[], primary: string } | undefined

    timeline.bus.on('attackResolved', (attack) => {
      if (attack.attacker !== me) return
      attacks.push([...attack.parts])
      field = { enemies: [...battle.enemies.ids], primary: battle.primary }
    })
    // After whichever action the wearer attacked in: its own, or one it attacked during.
    timeline.bus.on('actionUsed', () => {
      if (field === undefined) return
      const weak = battle.weaknesses === 'all' || battle.weaknesses.includes(wearer.kit.element)
      const chance = weak ? probabilityAtLeastEnemiesHit({ attacks, ...field }, 2) : 0
      attacks = []
      field = undefined
      if (chance > NEGLIGIBLE) {
        modifiers.apply({ id, target: me, source: me, chance: Math.min(1, chance), duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })

    return { attackerState: () => ({ lightConeConditionals: { cdBuffActive: certain(battle.presence(me, id)) } }) }
  },
}

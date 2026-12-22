import type { UnitId } from '../engine/events'
import { certain } from '../battle/battle'
import type { LightConeModule } from './equipment'

/**
 * Reforged in Hellfire (23059), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23059`).
 * Summary: Max HP +30% (37.5 to 60%). At the start of the wearer's turn it regenerates a fixed 20 Energy, once each wave. After
 * the wearer uses Skill to attack, the target enters "Purgatory" for 2 turns: it takes 30% (37.5, 45, 52.5, 60%) increased CRIT
 * DMG, and as much again from the wearer.
 *
 * - Max HP is always on and Fribbels adds it itself. Purgatory's CRIT DMG is Fribbels' `purgatoryState` switch
 *   (`ReforgedInHellfire.ts`; values match the text), supplied per enemy for the wearer and for teammates.
 * - The Energy is given at the wearer's first turn start: there is one wave.
 * - Purgatory goes on every enemy the Skill hit, after the hit, inside the wearer's action (so it counts as that action's
 *   debuff). "Uses Skill to attack" is an attack of the kernel's 'SKILL' ability. Mortenax Blade (1507) has an extra Skill that
 *   is a Follow-Up ATK, priced as 'FUA' (ability script: `AttackType` BPSkill), so his 'FUA' counts too.
 *
 * IN-GAME CHECK: which turn phase counts down Purgatory's 2 turns. Read as the end of the enemy's turn.
 */

export const PURGATORY = 'lightcone.23059.purgatory'
const ENERGY = 20
const TURNS = 2
/** The character whose 'FUA' attack is an extra use of his Skill. */
const MORTENAX = '1507'

export const ReforgedInHellfire: LightConeModule = {
  kind: 'lightCone',
  id: '23059',
  name: 'Reforged in Hellfire',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const purgatory = `${PURGATORY}:${me}`
    const extraSkill = wearer.kernel.unit.characterId === MORTENAX
    let energyGiven = false

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me || energyGiven) return
      energyGiven = true
      party.gainEnergy(me, ENERGY, { fixed: true })
    })

    timeline.bus.on('attackResolved', (attack) => {
      if (attack.attacker !== me || !(attack.ability === 'SKILL' || (extraSkill && attack.ability === 'FUA'))) return
      for (const enemy of targetsOf(attack.parts)) {
        battle.applyDebuff({ id: purgatory, target: enemy, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })

    /** The enemies the attack's parts reach: everyone for an AoE or a bounce, else the target (and its neighbours for a blast). */
    function targetsOf(parts: readonly { shape: string, target?: UnitId }[]): Set<UnitId> {
      const out = new Set<UnitId>()
      for (const part of parts) {
        if (part.shape === 'aoe' || part.shape === 'bounce') battle.enemies.ids.forEach((id) => out.add(id))
        else {
          const target = part.target ?? battle.primary
          out.add(target)
          if (part.shape === 'blast') battle.adjacentEnemies(target).forEach((id) => out.add(id))
        }
      }
      return out
    }

    const state = (enemy: UnitId) => ({ lightConeConditionals: { purgatoryState: certain(battle.presence(enemy, purgatory)) } })
    return { attackerState: state, teammateState: (_attacker, enemy) => state(enemy) }
  },
}

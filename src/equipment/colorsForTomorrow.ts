import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Colors for Tomorrow (23055), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23055`) and its script
 * (`ability-script.mjs --lc 23055`).
 * The wearer's DEF +48% (S1), always on, which Fribbels adds. "When the wearer uses Elation Skill on all allies": all
 * enemies take 22% more DMG for 3 turns (Fribbels, switch `inkSplashVulnerability`), the wearer gets a fixed 10 energy,
 * and all allies are healed for 10% of the wearer's DEF (S1), with the wearer's Outgoing Healing Boost.
 *
 * "On all allies": the script asks for an Elation Skill whose targets are allies. Read as an Elation Skill that hit no
 * enemy (no event names an ability's targets).
 *
 * IN-GAME CHECK: "3 turns" counts each enemy's own turns, at the end of each.
 */

export const INK_SPLASH = 'lightcone.23055.ink_splash'
const TURNS = 3
const ENERGY = 10
const HEAL_BY_SUPERIMPOSITION = [0.1, 0.125, 0.15, 0.175, 0.2] as const

export const ColorsForTomorrow: LightConeModule = {
  kind: 'lightCone',
  id: '23055',
  name: 'Colors for Tomorrow',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const share = HEAL_BY_SUPERIMPOSITION[level - 1]
    if (share === undefined) throw new Error(`Colors for Tomorrow: superimposition must be 1 to 5, got ${level}`)

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'elationSkill' || action.enemiesHit.length > 0) return
      for (const enemy of battle.enemies.ids) {
        battle.applyDebuff({ id: INK_SPLASH, target: enemy, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
      party.gainEnergy(me, ENERGY, { fixed: true })
      const stats = battle.combatStats(me)
      const amount = share * stats.DEF * (1 + stats.OHB)
      for (const member of battle.members) {
        for (const unit of [member.key, ...battle.memospritesOf(member.key)]) if (party.has(unit)) party.heal(unit, amount, me)
      }
    })

    const state = (enemy: UnitId) => ({ lightConeConditionals: { inkSplashVulnerability: battle.presence(enemy, INK_SPLASH) > 0 } })
    return { attackerState: state, teammateState: (_attacker, enemy) => state(enemy) }
  },
}

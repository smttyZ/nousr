import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Until the Flowers Bloom Again (23058), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23058`), the game's script
 * (`Ability23058`, Equip42.json) and Fribbels' conditionals. Elation wearers only (the light cone's path).
 * S1 to S5: CRIT DMG +60% to +120% (in Fribbels' stats), Energy Regeneration Rate +10% to +16% and 0.3% more per 10 Max Energy
 * above 120 (up to 360 above), and when the wearer uses an Elation Skill all enemies take 15% to 30% more DMG for 2 turns.
 *
 * - The vulnerability is applied before the Elation Skill's damage: the script's `MEquip_23058_Main` acts on `OnBeforeSkillUse` for
 *   the Elation skill type. It is replaced, not stacked (`Stacking: Replace`), and one id covers two wearers.
 * - The value is Fribbels' (`vulnerability` switch, whose default is on, so the module always says). Whoever applied it supplies it.
 * - Energy Regeneration Rate: the kernel has it in its combat stats only, and the runner takes a character's rate from its basic
 *   stats, which leave light cone passives out. So this module adds it to the wearer's rate. If the runner ever passes the
 *   combat rate, this must be removed or it counts twice.
 */

export const FLOWERS_VULNERABILITY = 'lightcone.23058.vulnerability'
const ERR = [0.10, 0.115, 0.13, 0.145, 0.16]
const ERR_PER_TEN = 0.003

export const UntilTheFlowersBloomAgain: LightConeModule = {
  kind: 'lightCone',
  id: '23058',
  name: 'Until the Flowers Bloom Again',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const elation = wearer.kit.path === 'Elation'

    if (elation) {
      const excess = Math.min(360, Math.max(0, wearer.kit.maxEnergy - 120))
      const rate = ERR[wearer.kernel.unit.superimposition - 1]! + Math.floor(excess / 10) * ERR_PER_TEN
      party.setStats(me, { energyRegen: party.get(me).energyRegen + rate })

      timeline.bus.on('actionStarted', ({ actor, kind }) => {
        if (actor !== me || kind !== 'elationSkill') return
        for (const enemy of battle.enemies.ids) {
          battle.applyDebuff({ id: FLOWERS_VULNERABILITY, target: enemy, source: me, duration: { turns: 2, tick: 'turnEnd' } })
        }
      })
    }

    const state = (enemy: UnitId) => ({
      lightConeConditionals: {
        vulnerability:
          certain(battle.presence(enemy, FLOWERS_VULNERABILITY)) && timeline.modifiers.get(enemy, FLOWERS_VULNERABILITY)?.source === me,
      },
    })
    return {
      attackerState: state,
      teammateState: (_attacker, enemy) => state(enemy),
    }
  },
}

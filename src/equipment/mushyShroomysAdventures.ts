import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Mushy Shroomy's Adventures (21064), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21064`) and script
 * (`ability-script.mjs --lc 21064`). Elation. "Increases the wearer's Elation by 12% (to 20%). When the wearer uses an Elation
 * Skill, increases Elation DMG taken by all enemies by 6% (to 10%) for 2 turn(s)."
 *
 * - Fribbels adds the Elation and prices the vulnerability (`elationVulnerability`, on by default, for the wearer and teammates).
 * - The effect is put on every enemy at the start of the Elation Skill (script: `OnBeforeSkillUse`), so that skill has it. It is
 *   counted here as a debuff, for 2 of the enemy's turns, counted at their end; a new Elation Skill restarts it.
 * - Two wearers: one effect, and whoever applied it last supplies the switch.
 *
 * IN-GAME CHECK: is it a debuff (Acheron, "debuffed enemy"), is it counted at the enemy's turn end, and do two wearers stack?
 */

export const SPORES = 'lightcone.21064.spores'
const TURNS = 2

export const MushyShroomysAdventures: LightConeModule = {
  kind: 'lightCone',
  id: '21064',
  name: "Mushy Shroomy's Adventures",

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Elation') return {}
    const { timeline } = battle

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor !== me || kind !== 'elationSkill') return
      for (const enemy of battle.enemies.ids) {
        battle.applyDebuff({ id: SPORES, target: enemy, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })

    const state = (enemy: UnitId) => ({
      lightConeConditionals: {
        elationVulnerability: certain(battle.presence(enemy, SPORES)) && timeline.modifiers.get(enemy, SPORES)?.source === me,
      },
    })
    return { attackerState: state, teammateState: (_attacker, enemy) => state(enemy) }
  },
}

import type { Battle } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Dreamville Adventure (21036), from the 4.7.0 in-game text (`lc-text.mjs 21036`) and script (`ability-script.mjs --lc 21036`).
 * Text: "After the wearer uses a certain type of ability such as Basic ATK, Skill, or Ultimate, all allies gain Childishness, which
 * increases allies' DMG for the same type of ability as used by the wearer by 12% (14/16/18/20%). Childishness only takes effect
 * for the most recent type of ability the wearer used and cannot be stacked."
 *
 * Fribbels has the FullTeam switches `basicDmgBuff`, `skillDmgBuff`, `ultDmgBuff` (teammate and own default off). The module turns
 * on the one for the last type, after that action (`OnAfterSkillUse`), so the action itself does not have it. The script removes
 * all three from every ally before adding, whoever added them, so two wearers share one state: the latest action of either wins,
 * with that wearer's superimposition. A downed wearer's buff goes (`OnDestroy`).
 *
 * IN-GAME CHECK: follow-ups and Elation Skills leave the current type as it is.
 */
type Type = 'basic' | 'skill' | 'ultimate'
const latest = new WeakMap<Battle, { type: Type, source: UnitId }>()

export const DreamvilleAdventure: LightConeModule = {
  kind: 'lightCone',
  id: '21036',
  name: 'Dreamville Adventure',

  create(battle, wearer) {
    const me = wearer.key
    superimpositionOf(wearer, 'Dreamville Adventure')
    battle.timeline.bus.on('actionUsed', (action) => {
      const { kind } = action
      if (action.actor !== me || action.summon !== undefined) return
      if (kind === 'basic' || kind === 'skill' || kind === 'ultimate') latest.set(battle, { type: kind, source: me })
    })
    const state = () => {
      const now = latest.get(battle)
      const type = now?.source === me && !battle.party.get(me).downed ? now.type : undefined
      return { lightConeConditionals: { basicDmgBuff: type === 'basic', skillDmgBuff: type === 'skill', ultDmgBuff: type === 'ultimate' } }
    }
    return { attackerState: state, teammateState: state }
  },
}

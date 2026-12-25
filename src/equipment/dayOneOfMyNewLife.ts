import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Day One of My New Life (21002), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21002`) and its ability script
 * (`ability-script.mjs --lc 21002`). Preservation. DEF +16% (to 24%) is always on and Fribbels adds it. After entering battle,
 * All-Type RES of all allies +8% (9, 10, 11, 12%); "abilities of the same type cannot stack".
 *
 * RES on an ally lowers the damage it takes, which is the timeline's side (Fribbels prices it as DMG reduction, which changes
 * no damage dealt). The module sets one damage reduction under one shared key on every ally, so two wearers do not stack: the
 * highest superimposition on the field counts. The script gives it to memosprites as they appear and takes it back when the
 * wearer leaves the battle.
 */

const REDUCTION = [0.08, 0.09, 0.1, 0.11, 0.12]

export const DAY_ONE_KEY = 'lightcone.21002.res'

export const DayOneOfMyNewLife: LightConeModule = {
  kind: 'lightCone',
  id: '21002',
  name: 'Day One of My New Life',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    if (!Number.isInteger(level) || level < 1 || level > 5) {
      throw new Error(`Day One of My New Life: superimposition must be 1 to 5, got ${level}`)
    }
    if (wearer.kit.path !== 'Preservation') return {}
    const { party, timeline } = battle

    /** What the wearers still on the field give: the highest of them. */
    const best = () => Math.max(0, ...battle.members
      .filter((m) => m.kit.path === 'Preservation' && m.equipment?.lightCone.id === '21002' && party.has(m.key) && !party.get(m.key).downed)
      .map((m) => REDUCTION[m.kernel.unit.superimposition - 1] ?? 0))

    const give = (id: UnitId) => {
      if (party.has(id)) party.setDamageReduction(id, DAY_ONE_KEY, best() || undefined)
    }
    const giveAll = () => {
      for (const m of battle.members) {
        give(m.key)
        for (const sprite of battle.memospritesOf(m.key)) give(sprite)
      }
    }

    giveAll()
    timeline.bus.on('memospriteAdded', ({ unit }) => give(unit))
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) giveAll()
    })

    return {}
  },
}

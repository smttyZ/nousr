import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Long May Rainbows Adorn the Sky (23042), from the in-game text (`node tools/gamedata/lc-text.mjs 23042`), the ability script
 * (`ability-script.mjs --lc 23042`) and Fribbels' `lightcone/5star/MayRainbowsRemainInTheSky.ts`. SPD +18 to 30% (a stat). "When the
 * wearer uses their Basic ATK, Skill, or Ultimate, consumes all allies' HP by an amount equal to 1% (1.25 / 1.5 / 1.75 / 2%) of their
 * respective current HP. After the next attack of the wearer's memosprite, it deals 1 instance of Additional DMG equal to 250% (to
 * 500%) of the total HP consumed to the attacked target. When the wearer's memosprite uses Memosprite Skill, increases the DMG taken
 * by all enemies by 18% (22.5 / 27 / 31.5 / 36%), lasting for 2 turn(s). Effects of the same type cannot stack."
 *
 * - The HP is consumed before the ability (script: `OnBeforeSkillUse`), from every ally character and memosprite, the wearer too,
 *   never below 1.
 * - DMG received: put on every enemy when the Memosprite Skill starts (script: `OnBeforeSkillUse`, so the Memosprite Skill has it). One debuff however many wearers; the wearer who put it on supplies Fribbels' `vulnerability`.
 *   2 of the enemy's turns, counted at their end.
 *
 * NOT MODELLED: the Additional DMG of the memosprite (250 to 500% of the HP consumed). It is a flat amount of the memosprite's type,
 * and an equipment module has no way to give the kernel an extra hit (only a kit's state has `extraHits`). The wearer's damage with
 * this light cone is therefore too low.
 * IN-GAME CHECK: that the 2 turns end at the enemy's turn end.
 * The passive works only for a wearer on the Path of Remembrance (Fribbels drops it for any other, so the module does nothing then).
 */

const CONSUMED = [0.01, 0.0125, 0.015, 0.0175, 0.02] as const
const TURNS = 2

export const RAINBOWS_VULNERABILITY = 'lightcone.23042.vulnerability'

export const LongMayRainbowsAdornTheSky: LightConeModule = {
  kind: 'lightCone',
  id: '23042',
  name: 'Long May Rainbows Adorn the Sky',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Remembrance') return {}
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const ratio = CONSUMED[level - 1]
    if (ratio === undefined) throw new Error(`Long May Rainbows Adorn the Sky: superimposition must be 1 to 5, got ${level}`)

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor === me) {
        if (action.kind !== 'basic' && action.kind !== 'skill' && action.kind !== 'ultimate') return
        for (const member of battle.members) {
          for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
            if (party.has(unit)) party.consumeHp(unit, ratio * party.get(unit).hp, me)
          }
        }
        return
      }
      if (action.kind !== 'skill' || action.owner !== me || !battle.isMemosprite(action.actor)) return
      for (const enemy of battle.enemies.ids) {
        battle.applyDebuff({ id: RAINBOWS_VULNERABILITY, target: enemy, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })

    const mine = (enemy: UnitId) =>
      timeline.modifiers.get(enemy, RAINBOWS_VULNERABILITY)?.source === me && certain(battle.presence(enemy, RAINBOWS_VULNERABILITY))

    return {
      attackerState: (enemy) => ({ lightConeConditionals: { vulnerability: mine(enemy) } }),
      teammateState: (_attacker, enemy) => ({ lightConeConditionals: { vulnerability: mine(enemy) } }),
    }
  },
}

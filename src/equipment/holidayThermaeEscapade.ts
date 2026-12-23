import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Holiday Thermae Escapade (21061), from `node tools/gamedata/lc-text.mjs 21061`; script `--lc 21061`; Fribbels
 * `4star/HolidayThermaeEscapade.ts`.
 * Text: "Increases the wearer's DMG dealt by 16% (to 32%). After the wearer attacks, there is a 100% base chance to inflict the
 * attacked target with Vulnerability, increasing the DMG they receive by 10% (11.5 / 13 / 14.5 / 16%) for 2 turn(s). Effects of the
 * same type cannot stack."
 *
 * - The DMG dealt is always on (Fribbels adds it). Fribbels' `vulnerability` is on by default, for the wearer and as a teammate;
 *   this module supplies it per enemy.
 * - Put on every enemy the wearer's attack hit, after the attack (script: `OnAfterAttack`), at the chance it was hit, and counted as
 *   a debuff that action inflicted. 2 of the enemy's turns, counted at their end.
 * - One Vulnerability however many wearers: the one who applied it last supplies the value.
 * - A memosprite's or summon's attack is not the wearer's. Nihility wearers only.
 *
 * IN-GAME CHECK: that the 2 turns end at the enemy's turn end.
 */

export const THERMAE_VULNERABILITY = 'lightcone.21061.vulnerability'

export const HolidayThermaeEscapade: LightConeModule = {
  kind: 'lightCone',
  id: '21061',
  name: 'Holiday Thermae Escapade',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    const me = wearer.key
    const { bus, modifiers } = battle.timeline

    // Before the other listeners, which read what the action inflicted.
    bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.summon !== undefined || action.kind === 'trigger') return
      for (const enemy of action.enemiesHit) {
        const chance = action.hitChance[enemy] ?? 0
        if (!(chance > 0)) continue
        modifiers.apply({ id: THERMAE_VULNERABILITY, target: enemy, source: me, debuff: true, chance, duration: { turns: 2, tick: 'turnEnd' } })
        const before = action.debuffChance[enemy] ?? 0
        if (!action.debuffed.includes(enemy)) action.debuffed.push(enemy)
        action.debuffChance[enemy] = 1 - (1 - before) * (1 - chance)
      }
    }, { priority: 50 })

    const state = (enemy: UnitId) => ({
      lightConeConditionals: {
        vulnerability: modifiers.get(enemy, THERMAE_VULNERABILITY)?.source === me && certain(battle.presence(enemy, THERMAE_VULNERABILITY)),
      },
    })
    return { attackerState: state, teammateState: (_attacker, enemy) => state(enemy) }
  },
}

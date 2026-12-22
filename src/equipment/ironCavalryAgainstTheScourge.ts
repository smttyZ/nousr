import type { SetModule, SetPieces } from './equipment'

/**
 * Iron Cavalry Against the Scourge (set 119), from the 4.7 in-game text (`node tools/gamedata/lc-text.mjs --set 119`); script:
 * `ability-script.mjs --set 119`. 2 pieces: Break Effect +16%. 4 pieces: at 150% Break Effect the wearer's Break DMG ignores
 * 10% DEF; at 250% its Super Break DMG additionally ignores 15%.
 *
 * Fribbels (IronCavalryAgainstTheScourge.ts) reads the live Break Effect itself and gives Break DMG the 10% and Super Break DMG the
 * 15%. The script (`MRelic_119_Sub`) gives Super Break DMG the 10% from 150% as well ("additionally"), so that part is injected here,
 * from the wearer's Break Effect as the kernel had it when the action started.
 */
const BREAK_EFFECT_NEEDED = 1.5
const DEF_IGNORED = 0.1

export const IronCavalryAgainstTheScourge: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Iron Cavalry Against the Scourge',
  setId: '119',

  create(battle, wearer, pieces: SetPieces) {
    if (pieces < 4) return {}
    let reached = false
    battle.timeline.bus.on('actionStarted', () => {
      reached = battle.combatStats(wearer.key).BE >= BREAK_EFFECT_NEEDED - 1e-9
    })
    return {
      attackerState: () =>
        reached
          ? { injectedBuffs: [{ stat: 'DEF_PEN', value: DEF_IGNORED, damageType: 'SUPER_BREAK', target: 'self', label: 'Iron Cavalry, Super Break' }] }
          : {},
    }
  },
}
